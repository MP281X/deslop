import type {DateTime} from 'effect'
import {Array, Function, HashMap, HashSet, Number, Option, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ChapterKey, ReadingChapter, Series} from '#chapters/contract.ts'
import {keyOf} from '#chapters/contract.ts'
import type {Direction, ChaptersModel} from '#chapters/screen.ts'
import {emptyPositions, nextTargetOf, opened} from '#chapters/screen.ts'
import {basedTurn, bookOf, readerAfterReset, turnPage, turnsOf} from '#chapters/shared.ts'
import {libraryOf, libraryRows, shelfOrder, targetOf} from '#library/screen.ts'

type ReadingPages = readonly {chapter: ChapterKey; page: number; src: string}[]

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
	const spread = bookOf(model.readerSize)
	const cached = cachedStrips.get(strip)
	if (cached?.spread === spread && cached.wide === model.widePages) return viewOf(cached, page)
	const entry = {
		pages:
			cached?.pages ??
			Array.flatMap(strip, chapter =>
				Array.map(chapter.pages, (src, at) => ({chapter: keyOf(chapter), page: at, src}))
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

// The pages of the turn before the one shown through `ahead` turns after it.
function stripesOf(reading: NonNullable<ReturnType<typeof chapterView>>, ahead = 2) {
	const start = Number.max(0, reading.turn - 1)
	return pipe(reading.turns, Array.drop(start), Array.take(reading.turn + ahead + 1 - start), Array.flatten)
}

// The iPhone downloads further ahead than it draws, so a run of quick turns, into the next chapter too, finds each page already on the phone.
function windowOf(model: ChaptersModel, reading: NonNullable<ReturnType<typeof chapterView>>) {
	return stripesOf(reading, model.native ? 5 : 2)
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
	// A page that failed stays in the window: its download asks again by itself.
	return Array.flatMap(windowOf(model, strip), index => {
		const page = strip.pages[index]
		if (page === undefined) return []
		return [{...page, index}]
	})
}

// The web's pages in the strip that have not drawn yet, each asked for again while it failed.
export function undrawnPages(model: ChaptersModel) {
	const strip = chapterView(model)
	if (model.native || strip === undefined) return []
	return Array.flatMap(stripesOf(strip), index => {
		const page = strip.pages[index]
		if (page === undefined || HashSet.has(model.loaded, index)) return []
		return [{index, src: page.src}]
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

// Whether a page is still in the window the strip keeps; the window is read once, however many pages are asked about.
export function mountedPages(model: ChaptersModel) {
	const reading = chapterView(model)
	if (reading === undefined) return Function.constFalse
	const window = HashSet.fromIterable(windowOf(model, reading))
	return (index: number, src: string) => reading.pages[index]?.src === src && HashSet.has(window, index)
}

export function imageOf<Model extends ChaptersModel>(
	model: Model,
	image: {aspect: number; index: number; src: string}
): Model {
	if (!mountedPages(model)(image.index, image.src)) return model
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

// The place the reader's chapter could not save, with the write it came from, so each failed write is told once.
export function failedSave(model: ChaptersModel, series: Series) {
	return Option.getOrUndefined(
		Option.flatMap(inChapterOf(model), number =>
			pipe(
				model.places,
				HashMap.get(keyOf({number, series})),
				Option.filter(place => !Option.contains(place.stale, true) || place.readerVisit === model.readerVisit),
				Option.flatMap(place => Option.map(place.problem, cause => ({cause, sequence: place.sequence})))
			)
		)
	)
}

export function savedOf(model: ChaptersModel, options: {readonly viewer: boolean}) {
	return {
		canMark: options.viewer && AsyncResult.isSuccess(model.progress),
		places: model.places,
		positions: Option.getOrUndefined(AsyncResult.value(model.progress))?.positions ?? emptyPositions
	}
}

function shelvesOf(model: ChaptersModel, now: DateTime.Utc, options: {readonly viewer: boolean}) {
	const saved = savedOf(model, options)
	return {
		manga: libraryRows(model.library, 'manga', now, saved),
		webcomic: libraryRows(model.library, 'webcomic', now, saved)
	}
}

// The series the open Duo shows before any tap: the one it showed first while that one is still listed, else the one the home lists first. Reading a series' last new chapter reorders the home, never the detail under him.
function implicitOf(shelves: ReturnType<typeof shelvesOf>, shown: Option.Option<Series>) {
	const order = shelfOrder(shelves)
	return pipe(
		shown,
		Option.filter(series => Array.contains(order, series)),
		Option.orElse(() => Array.head(order))
	)
}

// What the next update keeps as the series shown before any tap, pinned once the chapters and his places are read; left as it was while a series is chosen.
export function shownSeries(model: ChaptersModel, now: DateTime.Utc, shown: Option.Option<Series>) {
	if (Option.isSome(libraryOf(model.route).search.series)) return shown
	if (!AsyncResult.isSuccess(model.catalogue) || !AsyncResult.isSuccess(model.progress)) return shown
	return implicitOf(shelvesOf(model, now, {viewer: true}), shown)
}

export function chaptersScreen(
	model: ChaptersModel,
	now: DateTime.Utc,
	options: {readonly shown: Option.Option<Series>; readonly viewer: boolean}
) {
	const target = targetOf(model.route)
	const waiting = !options.viewer || Option.isNone(AsyncResult.value(model.catalogue))
	const reading = options.viewer ? chapterView(model) : undefined
	const current = inChapterOf(model)
	const shelves = shelvesOf(model, now, options)
	// The series chosen, else the one the open Duo shows beside the list before any tap.
	const series = Option.getOrElse(libraryOf(model.route).search.series, () =>
		Option.getOrElse(implicitOf(shelves, options.shown), Function.constant<Series>('manga'))
	)
	const chapters = shelves[series]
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
		chapters: {empty: Array.isReadonlyArrayEmpty(chapters), rows: chapters},
		edge,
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
		saveProblem: failedSave(model, series)?.cause,
		series,
		// Every series' chapters, for the home's counts of what is new.
		shelves,
		// Each turn of the strip is a slot of the pager; only the turns near the one shown hold their pages.
		turns: Array.map(reading?.turns ?? [], (indexes, at) => ({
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
		waiting
	}
}
