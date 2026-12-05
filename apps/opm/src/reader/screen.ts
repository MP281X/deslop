import type {DateTime} from 'effect'
import {Array, Boolean, Filter, Function, HashMap, HashSet, Number, Option, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {isWide} from '@deslop/components/model'

import type {ChapterKey, ReadingChapter} from '#chapters/contract.ts'
import {SERIES_NAMES, Series, keyOf} from '#chapters/contract.ts'
import type {Direction, ChaptersModel} from '#chapters/screen.ts'
import {emptyPositions, opened} from '#chapters/screen.ts'
import {basedTurn, bookOf, readerAfterReset, turnPage, turnsOf} from '#chapters/shared.ts'
import {seriesOf, targetOf, coverOf, findChapters, libraryRows} from '#library/screen.ts'

const cachedStrips = new WeakMap<
	readonly ReadingChapter[],
	{
		pages: readonly {chapter: ChapterKey; count: number; page: number; src: string}[]
		turns: ReturnType<typeof turnsOf>
		spread: boolean
		wide: ChaptersModel['widePages']
	}
>()

function chapterView(model: ChaptersModel) {
	if (model.reader?.page === undefined) return undefined
	const current = model.reader.page
	const strip = model.reader.strip
	const wide = model.widePages
	const spread = Boolean.match(model.native, {onFalse: () => bookOf(model), onTrue: () => model.spread})
	const cached = cachedStrips.get(strip)
	const found = Boolean.match(cached?.spread === spread && cached.wide === wide, {
		onFalse: () => {
			const entry = {
				pages:
					cached?.pages ??
					Array.flatMap(strip, chapter =>
						Array.map(chapter.pages, (src, page) => ({chapter: keyOf(chapter), count: chapter.pages.length, page, src}))
					),
				spread,
				turns: turnsOf(strip, spread, wide),
				wide
			}
			cachedStrips.set(strip, entry)
			return entry
		},
		onTrue: () => cached
	})
	if (found === undefined) return undefined
	const turn = pipe(
		found.turns,
		Array.findFirstIndex(pair => Array.contains(pair, current)),
		Option.getOrElse(Function.constant(-1))
	)
	return {pages: found.pages, turn, turns: found.turns}
}

function stripesOf(reading: NonNullable<ReturnType<typeof chapterView>>) {
	const start = Number.max(0, reading.turn - 1)
	return pipe(reading.turns, Array.drop(start), Array.take(reading.turn + 3 - start), Array.flatten)
}

// Two original scans share a scale; the whole spread fits even when its pages have different proportions.
export function spreadFrame(
	pages: readonly {aspect: number; visible: boolean}[],
	size: {height: number; width: number}
) {
	const [right, left] = Array.filter(pages, page => page.visible)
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

export function moved<Model extends ChaptersModel>(model: Model, direction: Direction): Model {
	const target = targetOf(model.route)
	const reading = chapterView(model)
	if (target === undefined || model.reader === undefined || reading === undefined) return model
	const pages = reading.turns[reading.turn + direction]
	if (pages === undefined) return model
	const progress = Option.getOrUndefined(AsyncResult.value(model.progress))
	const reader = readerAfterReset(model.reader, model.places, progress)
	const turned = Option.getOrUndefined(turnPage(reader, {opened: target.number, pages}))
	if (turned === undefined) return model
	// Crossing away from broken art must not mark that chapter's closing page read.
	const before = reading.turns[reading.turn] ?? []
	const pending = pipe(
		turned.saves,
		Array.filter(
			(save, index) =>
				index === turned.saves.length - 1 ||
				(save.position.done && Array.every(before, page => HashSet.has(model.loaded, page)))
		),
		Array.filter(
			save =>
				!pipe(
					model.places,
					HashMap.get(keyOf(save.position)),
					Option.exists(place => place.mark === true)
				)
		),
		Array.map(save => basedTurn(save, progress))
	)
	return opened({...model, reader: {...reader, bars: false, inView: turned.next.inView, page: turned.index, pending}})
}

export function visibleSaves<Model extends ChaptersModel>(model: Model) {
	const reading = chapterView(model)
	if (model.reader === undefined || reading === undefined) return {model, ready: false, updates: []}
	const loaded = HashSet.intersection(model.loaded, HashSet.fromIterable(stripesOf(reading)))
	const active = reading.turns[reading.turn] ?? []
	const ready = !Array.isReadonlyArrayEmpty(active) && Array.every(active, index => HashSet.has(loaded, index))
	if (!ready || Array.isReadonlyArrayEmpty(model.reader.pending)) {
		if (HashSet.size(loaded) === HashSet.size(model.loaded)) return {model, ready, updates: []}
		return {model: {...model, loaded}, ready, updates: []}
	}
	const finished = Array.reduce(model.reader.pending, model.reader.finished, (done, update) =>
		Boolean.match(update.position.done, {
			onFalse: Function.constant(done),
			onTrue: () => HashSet.add(done, update.position.number)
		})
	)
	return {
		model: {...model, loaded, reader: {...model.reader, finished, pending: []}},
		ready,
		updates: model.reader.pending
	}
}

export function mountedPage(model: ChaptersModel, index: number, src: string, visible = false) {
	const reading = chapterView(model)
	if (reading?.pages[index]?.src !== src) return false
	if (visible) return Array.contains(reading.turns[reading.turn] ?? [], index)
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
		widePages: Boolean.match(image.aspect > 1, {
			onFalse: () => HashSet.remove(model.widePages, image.src),
			onTrue: () => HashSet.add(model.widePages, image.src)
		})
	}
}

export function chaptersScreen(model: ChaptersModel, now: DateTime.Utc, viewer: boolean) {
	const target = targetOf(model.route)
	const series = seriesOf(model.route)
	const waiting = !viewer || Option.isNone(AsyncResult.value(model.catalogue))
	const reading = Boolean.match(viewer, {onFalse: Function.constUndefined, onTrue: () => chapterView(model)})
	const current = Option.getOrUndefined(model.reader?.inView ?? Option.none()) ?? target?.number
	const wide = isWide(model)
	const open = target !== undefined

	const loadCovers = Option.match(Option.fromUndefinedOr(model.coverWindow), {
		onNone: () => HashSet.empty<ChapterKey>(),
		onSome: window => {
			if (!String.startsWith(window.id, `${series}:`) || (open && !model.native && !wide)) {
				return HashSet.empty<ChapterKey>()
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
			return HashSet.fromIterable([...settled, ...Array.take(pending, 4)])
		}
	})
	const progress = AsyncResult.value(model.progress)
	const chapters = libraryRows(model.library, series, now, {
		...((wide || model.native) && !model.listHidden && current !== undefined && {current}),
		canMark: viewer && AsyncResult.isSuccess(model.progress),
		places: model.places,
		positions: Option.getOrUndefined(progress)?.positions ?? emptyPositions
	})
	const query = String.toLowerCase(String.trim(model.searchText))
	const rows = findChapters(chapters, query)
	const turn = reading?.turn ?? -1
	return {
		bars: model.reader?.bars === true,
		chapters: {empty: Array.isReadonlyArrayEmpty(rows), query, rows},
		listHidden: model.listHidden,
		listWidth: Number.clamp(model.width / 4, {maximum: 318, minimum: 192}),
		loadCovers,
		pages: Array.flatMap(Option.toArray(Option.fromUndefinedOr(reading)), strip => {
			const active = strip.turns[strip.turn] ?? []
			const visible = HashSet.fromIterable(active)

			return pipe(
				stripesOf(strip),
				Array.map(index =>
					Option.map(Option.fromUndefinedOr(strip.pages[index]), page => ({
						...page,
						aspect: pipe(model.shapes, HashMap.get(page.src), Option.getOrElse(Function.constant(0.71))),
						failed: HashSet.has(model.failed, page.src),
						index,
						side: Boolean.match(active.length < 2, {
							onFalse: () =>
								Boolean.match(index === active[1], {
									onFalse: Function.constant('right' as const),
									onTrue: Function.constant('left' as const)
								}),
							onTrue: Function.constant('single' as const)
						}),
						visible: HashSet.has(visible, index)
					}))
				),
				Array.getSomes
			)
		}),
		reader: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(target), chapter => ({
				id: keyOf(chapter),
				ready: turn >= 0,
				title: `Chapter ${current ?? chapter.number}`,
				waiting: turn < 0 && (!viewer || (!AsyncResult.isFailure(model.manifest) && model.reader?.expired === false))
			}))
		),
		saveProblem: Option.getOrUndefined(
			Option.flatMap(Option.fromUndefinedOr(current), number =>
				pipe(
					model.places,
					HashMap.get(keyOf({number, series})),
					Option.filter(place => place.stale !== true || place.readerVisit === model.readerVisit),
					Option.flatMap(place => Option.fromUndefinedOr(place.problem))
				)
			)
		),
		series,
		seriesChoices: Array.map(Series.literals, choice => ({
			checked: choice === series,
			series: choice,
			title: SERIES_NAMES[choice]
		})),
		// Every chapter of the series, whatever the search says: the home of covers.
		shelf: chapters,
		stale: AsyncResult.isFailure(model.catalogue),
		waiting,
		wide,
		width: model.width
	}
}
