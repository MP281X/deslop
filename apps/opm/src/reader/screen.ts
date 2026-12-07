import type {DateTime} from 'effect'
import {Array, Filter, Function, HashMap, HashSet, Number, Option, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isWide} from '@deslop/components/panes'

import type {ChapterKey, ReadingChapter} from '#chapters/contract.ts'
import {SERIES_NAMES, Series, keyOf} from '#chapters/contract.ts'
import type {Direction, ChaptersModel} from '#chapters/screen.ts'
import {emptyPositions, nextTargetOf, opened} from '#chapters/screen.ts'
import {basedTurn, bookOf, readerAfterReset, turnPage, turnsOf} from '#chapters/shared.ts'
import {seriesOf, targetOf, coverOf, libraryRows} from '#library/screen.ts'

type ReadingPages = readonly {chapter: ChapterKey; count: number; page: number; src: string}[]

const cachedStrips = new WeakMap<
	readonly ReadingChapter[],
	{pages: ReadingPages; spread: boolean; turns: ReturnType<typeof turnsOf>; wide: ChaptersModel['widePages']}
>()

function viewOf(found: {pages: ReadingPages; turns: ReturnType<typeof turnsOf>}, current: number) {
	const turn = pipe(
		found.turns,
		Array.findFirstIndex(pair => Array.contains(pair, current)),
		Option.getOrElse(Function.constant(-1))
	)
	return {pages: found.pages, turn, turns: found.turns}
}

function stripView(model: ChaptersModel, strip: readonly ReadingChapter[], page: number) {
	const spread = model.native ? model.spread : bookOf(model)
	const cached = cachedStrips.get(strip)
	if (cached?.spread === spread && cached.wide === model.widePages) return viewOf(cached, page)
	const entry = {
		pages:
			cached?.pages ??
			Array.flatMap(strip, chapter =>
				Array.map(chapter.pages, (src, at) => ({chapter: keyOf(chapter), count: chapter.pages.length, page: at, src}))
			),
		spread,
		turns: turnsOf(strip, {spread}, model.widePages),
		wide: model.widePages
	}
	cachedStrips.set(strip, entry)
	return viewOf(entry, page)
}

function chapterView(model: ChaptersModel) {
	return Option.getOrUndefined(
		Option.flatMap(model.reader, reader => Option.map(reader.page, page => stripView(model, reader.strip, page)))
	)
}

function stripesOf(reading: NonNullable<ReturnType<typeof chapterView>>) {
	const start = Number.max(0, reading.turn - 1)
	return pipe(reading.turns, Array.drop(start), Array.take(reading.turn + 3 - start), Array.flatten)
}

// Two original scans share a scale; the whole spread fits even when its pages have different proportions.
export function spreadFrame(pages: readonly {aspect: number}[], size: {height: number; width: number}) {
	const [right, left] = pages
	if (left === undefined || right === undefined || size.width <= 0 || size.height <= 0) return undefined
	const aspect = left.aspect + right.aspect
	const height = Number.min(size.height, size.width / aspect)
	const start = (size.width - height * aspect) / 2
	return {
		left: {height, left: start, width: height * left.aspect},
		right: {height, left: start + height * left.aspect, width: height * right.aspect}
	}
}

// Keep each local file leased to a page in the strip, not to the pane that the hinge can remount.
export function readingWindow(model: ChaptersModel) {
	const strip = chapterView(model)
	if (!model.native || strip === undefined) return []
	return Array.flatMap(stripesOf(strip), index => {
		const page = strip.pages[index]
		if (page === undefined || HashSet.has(model.failed, page.src)) return []
		return [{...page, index}]
	})
}

function turnTo<Model extends ChaptersModel>(model: Model, index: number) {
	const target = targetOf(model.route)
	const reading = chapterView(model)
	const current = Option.getOrUndefined(model.reader)
	if (target === undefined || current === undefined || reading === undefined) return model
	const pages = reading.turns[index]
	if (pages === undefined) return model
	const progress = AsyncResult.value(model.progress)
	const reader = readerAfterReset(current, model.places, progress)
	const turned = Option.getOrUndefined(turnPage(reader, {opened: target.number, pages}))
	if (turned === undefined) return model
	// Crossing away from broken art must not mark that chapter's closing page read.
	const before: readonly number[] = reading.turns[reading.turn] ?? []
	const pending = pipe(
		turned.saves,
		Array.filter(
			(save, at) =>
				at === turned.saves.length - 1 ||
				(save.position.done && Array.every(before, page => HashSet.has(model.loaded, page)))
		),
		Array.filter(
			save =>
				!pipe(
					model.places,
					HashMap.get(keyOf(save.position)),
					Option.exists(place => Option.contains(place.mark, true))
				)
		),
		Array.map(save => basedTurn(save, progress))
	)
	return opened({
		...model,
		reader: Option.some({
			...reader,
			bars: false,
			edge: false,
			held: Array.every(before, page => HashSet.has(model.loaded, page)) ? before : reader.held,
			inView: turned.next.inView,
			page: Option.some(turned.index),
			pending
		})
	})
}

// The pager is told to come back to the turn shown, where a reflow or a stray rest moved it.
export function replaced<Model extends ChaptersModel>(model: Model): Model {
	return Option.match(model.reader, {
		onNone: () => model,
		onSome: reader => ({...model, reader: Option.some({...reader, placed: reader.placed + 1})})
	})
}

// The pager came to rest on the turn that starts at this page, or on the place of the next chapter's first page. A page turns one turn at a time, so a rest further away is the pager losing its place, never a turn.
export function rested<Model extends ChaptersModel>(model: Model, page: number): Model {
	const reading = chapterView(model)
	const reader = Option.getOrUndefined(model.reader)
	if (reader === undefined || reading === undefined) return model
	if (page === reading.pages.length) {
		if (reader.edge || nextTargetOf(model) === undefined) return model
		if (reading.turn !== reading.turns.length - 1) return replaced(model)
		return {...model, reader: Option.some({...reader, edge: true})}
	}
	const index = pipe(
		reading.turns,
		Array.findFirstIndex(pair => Array.contains(pair, page)),
		Option.getOrElse(Function.constant(-1))
	)
	if (index !== reading.turn) {
		if (Math.abs(index - reading.turn) > 1) return replaced(model)
		return turnTo(model, index)
	}
	if (!reader.edge) return model
	return {...model, reader: Option.some({...reader, edge: false})}
}

export function moved<Model extends ChaptersModel>(model: Model, direction: Direction): Model {
	const reading = chapterView(model)
	if (reading === undefined) return model
	// From the place of the next chapter, only back is a turn.
	if (Option.exists(model.reader, reader => reader.edge)) {
		if (direction > 0) return model
		return rested(model, reading.turns[reading.turn]?.[0] ?? 0)
	}
	if (reading.turns[reading.turn + direction] !== undefined) return turnTo(model, reading.turn + direction)
	// Past the last turn lies the next chapter, once there is one.
	if (direction > 0) return rested(model, reading.pages.length)
	return model
}

export function visibleSaves<Model extends ChaptersModel>(model: Model) {
	const reading = chapterView(model)
	const reader = Option.getOrUndefined(model.reader)
	if (reader === undefined || reading === undefined) return {model, ready: false, updates: []}
	const loaded = HashSet.intersection(model.loaded, HashSet.fromIterable(stripesOf(reading)))
	const active = reading.turns[reading.turn] ?? []
	const ready = !Array.isReadonlyArrayEmpty(active) && Array.every(active, index => HashSet.has(loaded, index))
	// Once the turn is drawn, the page held for it has done its work.
	const settledReader = ready && !Array.isReadonlyArrayEmpty(reader.held) ? {...reader, held: []} : reader
	const settled = settledReader === reader ? model : {...model, reader: Option.some(settledReader)}
	if (!ready || Array.isReadonlyArrayEmpty(reader.pending)) {
		if (HashSet.size(loaded) === HashSet.size(model.loaded)) return {model: settled, ready, updates: []}
		return {model: {...settled, loaded}, ready, updates: []}
	}
	const finished = Array.reduce(reader.pending, reader.finished, (done, update) =>
		update.position.done ? HashSet.add(done, update.position.number) : done
	)
	return {
		model: {...settled, loaded, reader: Option.some({...settledReader, finished, pending: []})},
		ready,
		updates: reader.pending
	}
}

export function mountedPage(model: ChaptersModel, index: number, src: string) {
	const reading = chapterView(model)
	if (reading?.pages[index]?.src !== src) return false
	return Array.contains(stripesOf(reading), index)
}

export function imageOf<Model extends ChaptersModel>(
	model: Model,
	image: {aspect: number; index: number; src: string}
): Model {
	if (!mountedPage(model, image.index, image.src)) return model
	if (image.aspect <= 0) {
		return {...model, failed: HashSet.add(model.failed, image.src), loaded: HashSet.remove(model.loaded, image.index)}
	}
	return {
		...model,
		failed: HashSet.remove(model.failed, image.src),
		loaded: HashSet.add(model.loaded, image.index),
		shapes: HashMap.set(model.shapes, image.src, image.aspect),
		widePages: image.aspect > 1 ? HashSet.add(model.widePages, image.src) : HashSet.remove(model.widePages, image.src)
	}
}

// The pages of a turn, each with where it lies in a spread and whether it has decoded.
function pagesOf(
	model: ChaptersModel,
	reading: ReturnType<typeof chapterView>,
	indexes: readonly number[],
	options: {readonly visible: boolean}
) {
	return Array.getSomes(
		Array.map(indexes, (index, place) => {
			const pairSide = place === 1 ? ('left' as const) : ('right' as const)
			const side = indexes.length < 2 ? ('single' as const) : pairSide
			return Option.map(Option.fromUndefinedOr(reading?.pages[index]), page => ({
				...page,
				aspect: pipe(model.shapes, HashMap.get(page.src), Option.getOrElse(Function.constant(0.71))),
				failed: HashSet.has(model.failed, page.src),
				index,
				loaded: HashSet.has(model.loaded, index),
				side,
				visible: options.visible
			}))
		})
	)
}

// The chapter the reader is in, else the one the route opens.
export function inChapterOf(model: ChaptersModel) {
	return pipe(
		model.reader,
		Option.flatMap(reader => reader.inView),
		Option.orElse(() => Option.map(Option.fromUndefinedOr(targetOf(model.route)), chapter => chapter.number))
	)
}

export function chaptersScreen(model: ChaptersModel, now: DateTime.Utc, options: {readonly viewer: boolean}) {
	const target = targetOf(model.route)
	const series = seriesOf(model.route)
	const waiting = !options.viewer || Option.isNone(AsyncResult.value(model.catalogue))
	const reading = options.viewer ? chapterView(model) : undefined
	const current = inChapterOf(model)
	const wide = isWide(model)

	const covers = Option.match(model.coverWindow, {
		onNone: () => ({loading: HashSet.empty<ChapterKey>(), settled: HashSet.empty<ChapterKey>()}),
		onSome: window => {
			if (!String.startsWith(window.id, `${series}:`) || (target !== undefined && !model.native && !wide)) {
				return {loading: HashSet.empty<ChapterKey>(), settled: HashSet.empty<ChapterKey>()}
			}
			const [settled, pending] = pipe(
				window.visible,
				Array.filter(key => Option.isSome(coverOf(model, key))),
				Array.partition(
					Filter.fromPredicate(
						key => Option.getOrUndefined(coverOf(model, key)) === Option.getOrUndefined(HashMap.get(model.covers, key))
					)
				)
			)
			return {
				loading: HashSet.fromIterable([...settled, ...Array.take(pending, 4)]),
				settled: HashSet.fromIterable(settled)
			}
		}
	})
	const progress = AsyncResult.value(model.progress)
	const saved = {
		canMark: options.viewer && AsyncResult.isSuccess(model.progress),
		current: wide ? current : Option.none(),
		places: model.places,
		positions: Option.getOrUndefined(progress)?.positions ?? emptyPositions
	}
	const chapters = libraryRows(model.library, series, now, saved)
	const turn = reading?.turn ?? -1
	// The chapter after the last one in the strip, while its pages have not come into it.
	const edge = Option.getOrUndefined(
		Option.map(Option.fromUndefinedOr(nextTargetOf(model)), chapter => ({
			failed: AsyncResult.isFailure(model.nextManifest),
			key: `${reading?.pages.length ?? 0}`,
			number: chapter.number,
			selected: Option.exists(model.reader, reader => reader.edge)
		}))
	)
	const atEdge = edge?.selected === true
	return {
		bars: Option.exists(model.reader, reader => reader.bars),
		chapters: {empty: Array.isReadonlyArrayEmpty(chapters), rows: chapters},
		edge,
		listWidth: Number.clamp(model.width / 4, {maximum: 318, minimum: 192}),
		loadCovers: covers.loading,
		reader: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(target), chapter => ({
				id: keyOf(chapter),
				placed: Option.match(model.reader, {onNone: Function.constant(0), onSome: reader => reader.placed}),
				ready: turn >= 0,
				// The place the pager rests on: the turn's first page, or the next chapter's.
				selection: atEdge ? edge.key : `${reading?.turns[turn]?.[0] ?? 0}`,
				title: `Chapter ${Option.getOrElse(current, Function.constant(chapter.number))}`,
				waiting:
					turn < 0 &&
					(!options.viewer ||
						(!AsyncResult.isFailure(model.manifest) && Option.exists(model.reader, reader => !reader.expired)))
			}))
		),
		saveProblem: Option.getOrUndefined(
			Option.flatMap(current, number =>
				pipe(
					model.places,
					HashMap.get(keyOf({number, series})),
					Option.filter(place => !Option.contains(place.stale, true) || place.readerVisit === model.readerVisit),
					Option.flatMap(place => place.problem)
				)
			)
		),
		series,
		seriesChoices: Array.map(Series.literals, choice => ({
			checked: choice === series,
			series: choice,
			title: SERIES_NAMES[choice]
		})),
		settledCovers: covers.settled,
		// Every chapter of the series.
		shelf: chapters,
		// Every series' chapters, for the home's counts of what is new.
		shelves: {
			manga: libraryRows(model.library, 'manga', now, saved),
			webcomic: libraryRows(model.library, 'webcomic', now, saved)
		},
		stale: AsyncResult.isFailure(model.catalogue),
		// Each turn of the strip is a slot of the pager; only the turns near the one shown hold their pages.
		turns: Array.map(reading?.turns ?? [], (indexes, at) => ({
			current: at === turn,
			// While the shown turn decodes, the last page drawn whole stays under it.
			held:
				at === turn &&
				!Array.every(indexes, index => HashSet.has(model.loaded, index)) &&
				!Array.some(indexes, index => HashSet.has(model.failed, reading?.pages[index]?.src ?? ''))
					? pagesOf(
							model,
							reading,
							Option.match(model.reader, {
								onNone: Function.constant(Array.empty<number>()),
								onSome: reader => reader.held
							}),
							{visible: false}
						)
					: Array.empty(),
			key: `${indexes[0]}`,
			pages: Number.between(at, {maximum: turn + 2, minimum: turn - 1})
				? pagesOf(model, reading, indexes, {visible: at === turn})
				: Array.empty()
		})),
		waiting,
		wide,
		width: model.width
	}
}
