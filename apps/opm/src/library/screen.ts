import type {DateTime} from 'effect'
import {Effect, Array, Function, HashMap, Number, Option, Order, Schema, SchemaGetter, pipe} from 'effect'

import {Route} from 'effect/ui'

import {dayOf, isSameDay} from '@deslop/components/format'
import type {ToolbarMenuItemOptions} from '@deslop/components/model'

import {ChapterNumberFromString, Series, ChapterEntry, ChapterKey, keyOf} from '#chapters/contract.ts'
import type {ChapterIdentity, ChapterNumber, Position, ReadingTurn} from '#chapters/contract.ts'
import type {Progress, Places} from '#chapters/shared.ts'

export type Library = typeof Library.Type
export const Library = Schema.Struct({
	adjacent: Schema.HashMap(ChapterKey, ChapterEntry),
	entries: Schema.HashMap(ChapterKey, ChapterEntry),
	manga: Schema.Array(ChapterEntry),
	webcomic: Schema.Array(ChapterEntry)
})

export function coverOf(model: {library: Library}, id: ChapterKey) {
	return pipe(
		model.library.entries,
		HashMap.get(id),
		Option.flatMap(row => row.cover)
	)
}

export const emptyLibrary = Library.make({adjacent: HashMap.empty(), entries: HashMap.empty(), manga: [], webcomic: []})

function neighbours(items: readonly ChapterEntry[]) {
	return pipe(items, Array.drop(1), Array.zip(items))
}

export function indexLibrary(entries: readonly ChapterEntry[]): Library {
	const manga = Array.filter(entries, chapter => chapter.series === 'manga')
	const webcomic = Array.filter(entries, chapter => chapter.series === 'webcomic')
	return {
		adjacent: HashMap.fromIterable(
			Array.map([...neighbours(manga), ...neighbours(webcomic)], pair => [keyOf(pair[0]), pair[1]] as const)
		),
		entries: HashMap.fromIterable(Array.map(entries, chapter => [keyOf(chapter), chapter] as const)),
		manga,
		webcomic
	}
}

function rowOf(
	entry: ChapterEntry,
	now: DateTime.Utc,
	reading: Option.Option<Position>,
	options: {readonly fresh: boolean; readonly mark: boolean}
) {
	const done = Option.exists(reading, position => position.done)
	const progress = pipe(
		reading,
		Option.filter(position => entry.pageCount !== 0 && !position.done && position.page > 0),
		Option.map(position => {
			const page = Number.min(position.page + 1, entry.pageCount)
			return {
				line: `p. ${page} of ${entry.pageCount}`,
				ratio: page / entry.pageCount,
				text: `${page}/${entry.pageCount}`
			}
		}),
		Option.getOrUndefined
	)
	const date = Option.match(entry.postedAt, {
		onNone: Function.constant(''),
		onSome: at => (isSameDay(at, now) ? 'Today' : dayOf(at, now))
	})
	const toggle = done
		? ({id: `unread:${keyOf(entry)}`, label: 'Unread', symbol: 'xmark'} satisfies ToolbarMenuItemOptions)
		: ({id: `read:${keyOf(entry)}`, label: 'Read', symbol: 'checkmark'} satisfies ToolbarMenuItemOptions)
	return {
		cover: Option.getOrUndefined(entry.cover),
		data: {id: keyOf(entry), title: `Chapter ${entry.number}`},
		date,
		// A chapter newer than any opened and not opened itself.
		fresh: options.fresh,
		mark: options.mark ? toggle : undefined,
		muted: done,
		number: `${entry.number}`,
		progress,
		// How far into the chapter the saved page is: none before it was opened, all of it once read.
		ratio: done ? 1 : (progress?.ratio ?? 0),
		series: entry.series
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

// The home's series in its one order: those with a new chapter first, then the rest, each in the catalogue's order; a series with no chapters is not listed.
export function shelfOrder(shelves: Record<Series, readonly ChapterRow[]>): readonly Series[] {
	return pipe(
		Series.literals,
		Array.filter(series => Array.isReadonlyArrayNonEmpty(shelves[series])),
		Array.sort(
			Order.mapInput(Order.Boolean, (series: Series) => !Array.some(shelves[series], chapter => chapter.fresh))
		)
	)
}

// The chapter a Continue/Read CTA opens: the chapter currently in progress, else the oldest fresh chapter, else the newest chapter.
export function resumeTarget(rows: readonly ChapterRow[]) {
	return pipe(
		Array.findFirst(rows, chapter => chapter.progress !== undefined),
		Option.orElse(() => Array.findLast(rows, chapter => chapter.fresh)),
		Option.orElse(() => Array.head(rows))
	)
}

export type Selection = {readonly canMark: boolean; readonly places: Places; readonly positions: Progress['positions']}
function positionOf(chapter: ChapterEntry, state: Selection) {
	const key = keyOf(chapter)
	return Option.orElse(
		pipe(
			state.places,
			HashMap.get(key),
			Option.filter(place => !Option.contains(place.stale, true)),
			Option.map(place => place.position)
		),
		() =>
			pipe(
				state.positions,
				HashMap.get(key),
				Option.map(point => point.position)
			)
	)
}

// The newest chapter the reader has opened; with none opened yet no chapter is newer than where they are.
function newestOpened(entries: readonly ChapterEntry[], saved: Selection) {
	return pipe(
		entries,
		Array.filter(chapter => Option.isSome(positionOf(chapter, saved))),
		Array.map(chapter => chapter.number),
		Array.match({
			onEmpty: Option.none<ChapterNumber>,
			onNonEmpty: numbers => Option.some(Array.max(numbers, Order.Number))
		})
	)
}

function canMark(chapter: ChapterEntry, state: Selection) {
	return (
		state.canMark &&
		chapter.pageCount > 0 &&
		!pipe(
			state.places,
			HashMap.get(keyOf(chapter)),
			Option.exists(place => Option.contains(place.mark, true))
		)
	)
}

// A chapter's Read or Unread item, as its id names it: `read:<chapter>` or `unread:<chapter>`.
export type MarkChoice = typeof MarkChoice.Type
export const MarkChoice = pipe(
	Schema.TemplateLiteralParser([Schema.Literals(['read', 'unread']), ':', ChapterKey]),
	Schema.decodeTo(Schema.toType(Schema.Struct({done: Schema.Boolean, key: ChapterKey})), {
		decode: SchemaGetter.transform(parts => ({done: parts[0] === 'read', key: parts[2]})),
		encode: SchemaGetter.transform(mark => [mark.done ? 'read' : 'unread', ':', mark.key] as const)
	})
)

export function markTurn(library: Library, places: Places, progress: Progress, mark: MarkChoice) {
	const chapter = Option.getOrUndefined(HashMap.get(library.entries, mark.key))
	const state = {canMark: true, places, positions: progress.positions}
	if (chapter === undefined || !canMark(chapter, state)) return undefined
	const point = Option.getOrUndefined(HashMap.get(progress.positions, mark.key))
	if (Option.exists(positionOf(chapter, state), position => position.done) === mark.done) return undefined
	return {
		base: {epoch: progress.epoch, version: point?.version ?? 0},
		mark: Option.some<true>(true),
		position: {
			done: mark.done,
			number: chapter.number,
			page: mark.done ? chapter.pageCount - 1 : 0,
			series: chapter.series
		}
	} satisfies ReadingTurn
}

// The Read and Unread marks that finished between two reads of the places: each one a mark that waited and waits no more, landed when the saved place now agrees with it.
export function finishedMarks(before: Places, after: Places, progress: Option.Option<Progress>) {
	return pipe(
		HashMap.toEntries(before),
		Array.filter(entry => Option.contains(entry[1].mark, true) && !HashMap.has(after, entry[0])),
		Array.map(entry =>
			pipe(
				progress,
				Option.flatMap(saved => HashMap.get(saved.positions, entry[0])),
				Option.exists(point => point.position.done === entry[1].position.done)
			)
		)
	)
}

type Rows = Selection & {now: DateTime.Utc; rows: readonly ChapterRow[]}
const cachedRows = new WeakMap<readonly ChapterEntry[], Rows>()

// Image, gesture and layout messages don't derive the catalogue again. Progress only reshapes rows whose position changed.
export function libraryRows(library: Library, series: Series, now: DateTime.Utc, saved: Selection) {
	const entries = library[series]
	const previous = cachedRows.get(entries)
	if (
		previous?.now === now &&
		previous.canMark === saved.canMark &&
		previous.places === saved.places &&
		previous.positions === saved.positions
	) {
		return previous.rows
	}
	const latest = newestOpened(entries, saved)
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const cached = previous?.rows[index]
		const mark = canMark(chapter, saved)
		const fresh = Option.isNone(progress) && Option.exists(latest, number => chapter.number > number)
		if (
			cached !== undefined &&
			previous?.now === now &&
			cached.fresh === fresh &&
			(cached.mark !== undefined) === mark
		) {
			if (Option.getOrUndefined(positionOf(chapter, previous)) === Option.getOrUndefined(progress)) return cached
		}
		return rowOf(chapter, now, progress, {fresh, mark})
	})
	cachedRows.set(entries, {...saved, now, rows})
	return rows
}

// How far into a chapter the saved place is, for the rail's ring and the header: the page and how much of the chapter is behind it. Without a chapter named it is the newest one opened.
export function placeOf(library: Library, series: Series, saved: Selection, number: Option.Option<ChapterNumber>) {
	return pipe(
		Option.orElse(number, () => newestOpened(library[series], saved)),
		Option.flatMap(chosen => HashMap.get(library.entries, keyOf({number: chosen, series}))),
		Option.filter(chapter => chapter.pageCount > 0),
		Option.map(chapter => {
			const position = Option.getOrUndefined(positionOf(chapter, saved))
			if (position === undefined) return {count: chapter.pageCount, page: 0}
			return {count: chapter.pageCount, page: Number.min(position.page + 1, chapter.pageCount)}
		})
	)
}

export type OpmRoute = typeof OpmRoute.Type
export const OpmRoute = Route.union({
	Library: Route.make('/', {
		search: {chapter: Schema.OptionFromOptional(ChapterNumberFromString), series: Schema.OptionFromOptional(Series)}
	}),
	NotFound: Route.make('/*')
})

export function libraryOf(route: OpmRoute) {
	if (OpmRoute.isAnyOf(['Library'])(route)) return route
	return OpmRoute.Library({params: {}, search: {}})
}

export function seriesOf(route: OpmRoute) {
	return Option.getOrElse(libraryOf(route).search.series, Function.constant<Series>('manga'))
}

export function targetOf(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route)) return undefined
	return Option.getOrUndefined(
		Option.map(route.search.chapter, number => ({number, series: seriesOf(route)}) satisfies ChapterIdentity)
	)
}

export function chapterLink(linkScheme: string) {
	type ChapterActivityLink = typeof ChapterActivityLink.Type
	const ChapterActivityLink = Schema.TemplateLiteralParser([
		linkScheme,
		'://chapter/',
		Series,
		'/',
		ChapterNumberFromString
	])

	return (url: string) =>
		Option.map(Schema.decodeUnknownOption(ChapterActivityLink)(url), parts => ({
			followed: Effect.void,
			path: OpmRoute.print(
				OpmRoute.Library({params: {}, search: {chapter: Option.some(parts[4]), series: Option.some(parts[2])}})
			)
		}))
}
