import type {DateTime} from 'effect'
import {Effect, Array, Function, HashMap, Number, Option, Order, Schema, SchemaGetter, String, pipe} from 'effect'

import {Route} from 'effect/ui'

import {dayOf, isSameDay} from '@deslop/components/format'
import type {ToolbarMenuItemOptions} from '@deslop/components/model'

import {
	ChapterNumberFromString,
	Series,
	ChapterEntry,
	ChapterKey,
	ReadingIntent,
	isNewRelease,
	keyOf,
	readingAt,
	Position
} from '#chapters/contract.ts'
import type {ChapterIdentity, ChapterNumber} from '#chapters/contract.ts'
import {PlaceState, baseOf, isPending, shownReading} from '#chapters/shared.ts'
import type {PlannedSave, Progress, Places} from '#chapters/shared.ts'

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

// One status for a row's mark: new, not started, part read or read.
function stateOf(options: {readonly done: boolean; readonly fresh: boolean; readonly reading: boolean}) {
	if (options.done) return 'read' as const
	if (options.reading) return 'reading' as const
	return options.fresh ? ('new' as const) : ('unread' as const)
}

function rowOf(
	entry: ChapterEntry,
	now: DateTime.Utc,
	reading: Option.Option<Position>,
	options: {readonly fresh: boolean; readonly mark: ReturnType<typeof markState>}
) {
	const done = Option.exists(reading, position => position.done)
	const progress = pipe(
		reading,
		Option.filter(position => entry.pageCount !== 0 && !position.done && position.page > 0),
		Option.map(position => {
			const page = Number.min(position.page + 1, entry.pageCount)
			return {
				line: `Page ${page} of ${entry.pageCount}`,
				ratio: page / entry.pageCount,
				text: `${page} / ${entry.pageCount}`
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
	const title = `Chapter ${entry.number}`
	const name = String.trim(entry.title)
	const named = String.isNonEmpty(name) && name !== title
	const state = stateOf({done, fresh: options.fresh, reading: progress !== undefined})
	return {
		cover: Option.getOrUndefined(entry.cover),
		data: {id: keyOf(entry), title},
		date,
		display: named ? `${entry.number}  ${name}` : title,
		// A chapter newer than any opened and not opened itself.
		fresh: options.fresh,
		mark: options.mark === undefined ? undefined : {...toggle, disabled: options.mark === 'saving'},
		muted: done,
		// The chapter's own name, or its number alone where the source gives none.
		name: named ? name : title,
		number: `${entry.number}`,
		progress,
		// How far into the chapter the saved page is: none before it was opened, all of it once read.
		ratio: done ? 1 : (progress?.ratio ?? 0),
		series: entry.series,
		state,
		// What the status glyph says to a screen reader.
		status: {
			new: 'New',
			read: 'Read',
			reading: `${Number.round((progress?.ratio ?? 0) * 100, 0)}% read`,
			unread: 'Unread'
		}[state]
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

export type Selection = {readonly canMark: boolean; readonly places: Places; readonly positions: Progress['positions']}
function positionOf(chapter: ChapterEntry, state: Selection) {
	const key = keyOf(chapter)
	// The reader moves immediately. The shelf reports a finish only once acknowledged.
	const committed = pipe(
		state.places,
		HashMap.get(key),
		Option.filter(place => PlaceState.isAnyOf(['Saved'])(place.state))
	)
	return shownReading(committed, readingAt(state.positions, key))
}

function markState(chapter: ChapterEntry, state: Selection) {
	if (!state.canMark || chapter.pageCount === 0) return undefined
	return pipe(state.places, HashMap.get(keyOf(chapter)), Option.exists(isPending))
		? ('saving' as const)
		: ('ready' as const)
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
	if (chapter === undefined || markState(chapter, state) !== 'ready') return undefined
	if (Option.exists(positionOf(chapter, state), position => position.done) === mark.done) return undefined
	return {
		base: baseOf(progress, mark.key),
		intent: ReadingIntent.cases.Mark.make({chapter: {number: chapter.number, series: chapter.series}, read: mark.done}),
		pages: chapter.pageCount
	} satisfies PlannedSave
}

// The Read and Unread marks that stopped waiting between two reads of the places: each landed when acknowledged, or when its place left because the committed one agrees with it.
export function finishedMarks(before: Places, after: Places, progress: Option.Option<Progress>) {
	return Array.flatMap(HashMap.toEntries(before), entry => {
		const place = entry[1]
		if (!ReadingIntent.isAnyOf(['Mark'])(place.intent) || !PlaceState.isAnyOf(['Saving'])(place.state)) return []
		const wanted = place.intent.read ? 'read' : 'unread'
		return pipe(
			after,
			HashMap.get(entry[0]),
			Option.match({
				onNone: () => [
					Option.exists(progress, saved => Position.reading(readingAt(saved.positions, entry[0])) === wanted)
				],
				onSome: next => {
					if (next.sequence !== place.sequence || PlaceState.isAnyOf(['Saving'])(next.state)) return []
					return [PlaceState.isAnyOf(['Saved'])(next.state)]
				}
			})
		)
	})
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
	const latest = pipe(
		entries,
		Array.filter(chapter => Position.reading(positionOf(chapter, saved)) !== 'unread'),
		Array.map(chapter => chapter.number),
		Array.match({
			onEmpty: Option.none<ChapterNumber>,
			onNonEmpty: numbers => Option.some(Array.max(numbers, Order.Number))
		})
	)
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const cached = previous?.rows[index]
		const mark = markState(chapter, saved)
		const fresh = isNewRelease(Position.reading(progress), chapter.number, latest)
		if (
			cached !== undefined &&
			previous?.now === now &&
			cached.fresh === fresh &&
			(cached.mark !== undefined) === (mark !== undefined) &&
			(cached.mark?.disabled === true) === (mark === 'saving')
		) {
			if (Option.getOrUndefined(positionOf(chapter, previous)) === Option.getOrUndefined(progress)) return cached
		}
		return rowOf(chapter, now, progress, {fresh, mark})
	})
	cachedRows.set(entries, {...saved, now, rows})
	return rows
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
	type ChapterLink = typeof ChapterLink.Type
	const ChapterLink = Schema.TemplateLiteralParser([linkScheme, '://chapter/', Series, '/', ChapterNumberFromString])

	return (url: string) =>
		Option.map(Schema.decodeUnknownOption(ChapterLink)(url), parts => ({
			followed: Effect.void,
			path: OpmRoute.print(
				OpmRoute.Library({params: {}, search: {chapter: Option.some(parts[4]), series: Option.some(parts[2])}})
			)
		}))
}
