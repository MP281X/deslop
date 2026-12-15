import type {DateTime} from 'effect'
import {
	Effect,
	Array,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Predicate,
	Schema,
	SchemaGetter,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Route} from 'effect/ui'

import {dayOf, isSameDay} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'

import {
	ChapterNumberFromString,
	Series,
	ChapterEntry,
	ChapterKey,
	ReadingIntent,
	isNewRelease,
	newestOpened,
	keyOf,
	readingAt,
	Position,
	ChapterIdentity
} from '#chapters/contract.ts'
import {PlannedSave, PlaceState, baseOf, isPending, shownReading} from '#chapters/shared.ts'
import type {Progress, Places} from '#chapters/shared.ts'

const STATES = {
	new: {label: 'New', state: 'new'},
	read: {label: 'Read', state: 'healthy'},
	reading: {label: 'Reading', state: 'progress'},
	unread: {label: 'Unread', state: 'inactive'}
} as const satisfies Record<ReturnType<typeof stateOf>, {readonly label: string; readonly state: State}>

export class Library extends Schema.Class<Library, {readonly brand: unique symbol}>('opm/Library')({
	adjacent: Schema.HashMap(ChapterKey, ChapterEntry),
	entries: Schema.HashMap(ChapterKey, ChapterEntry),
	manga: Schema.Array(ChapterEntry),
	webcomic: Schema.Array(ChapterEntry)
}) {}

export function coverOf(model: {library: Library}, id: ChapterKey) {
	return pipe(model.library.entries, HashMap.get(id), Option.flatMap(Struct.get('cover')))
}

export const emptyLibrary = Library.make({adjacent: HashMap.empty(), entries: HashMap.empty(), manga: [], webcomic: []})

// The series as a glyph where a cover is missing or failed: a book for the manga and a globe for the web.
export const SERIES_GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

function neighbours(items: readonly ChapterEntry[]) {
	return pipe(items, Array.drop(1), Array.zip(items))
}

export function indexLibrary(entries: readonly ChapterEntry[]): Library {
	const manga = Array.filter(entries, chapter => chapter.series === 'manga')
	const webcomic = Array.filter(entries, chapter => chapter.series === 'webcomic')
	return Library.make({
		adjacent: HashMap.fromIterable(
			Array.map([...neighbours(manga), ...neighbours(webcomic)], pair => Tuple.make(keyOf(pair[0]), pair[1]))
		),
		entries: HashMap.fromIterable(Array.map(entries, chapter => Tuple.make(keyOf(chapter), chapter))),
		manga,
		webcomic
	})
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
	const done = Option.exists(reading, Struct.get('done'))
	const progress = pipe(
		reading,
		Option.filter(position => entry.pageCount !== 0 && !position.done && position.page > 0),
		Option.map(position => {
			const page = Number.min(Number.increment(position.page), entry.pageCount)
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
		? Control.cases.Command.make({
				id: `unread:${ChapterIdentity.format(entry)}`,
				label: 'Mark unread',
				symbol: Option.some('xmark')
			})
		: Control.cases.Command.make({
				id: `read:${ChapterIdentity.format(entry)}`,
				label: 'Mark read',
				symbol: Option.some('checkmark')
			})
	const title = `Chapter ${entry.number}`
	const name = String.trim(entry.title)
	const named = String.isNonEmpty(name) && name !== title
	const state = stateOf({done, fresh: options.fresh, reading: Predicate.isNotUndefined(progress)})
	return {
		cover: Option.getOrUndefined(entry.cover),
		data: {id: ChapterIdentity.format(entry), number: entry.number, title},
		date,
		display: named ? `${entry.number}  ${name}` : title,
		// A chapter newer than any opened and not opened itself.
		fresh: options.fresh,
		identity: keyOf(entry),
		indicator: STATES[state].state,
		mark: Predicate.isUndefined(options.mark) ? undefined : {...toggle, disabled: options.mark === 'saving'},
		muted: done,
		// The chapter's own name, or its number alone where the source gives none.
		name: named ? name : title,
		number: `${entry.number}`,
		// How many pages the chapter has, none where its source lists none yet.
		pages: entry.pageCount,
		progress,
		// How far into the chapter the saved page is: none before it was opened, all of it once read.
		ratio: done ? 1 : (progress?.ratio ?? 0),
		series: entry.series,
		state,
		status: STATES[state].label
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

// The home's series in its one order: those with a new chapter first, then the rest, each in the catalogue's order; a series with no chapters is not listed.
export function shelfOrder(shelves: Record<Series, readonly ChapterRow[]>): readonly Series[] {
	return pipe(
		Series.literals,
		Array.filter(series => Array.isReadonlyArrayNonEmpty(shelves[series])),
		Array.sortWith(series => !Array.some(shelves[series], Struct.get('fresh')), Order.Boolean)
	)
}

// The series with chapters, in the catalogue's one order: the manga first.
export function listedSeries(shelves: Record<Series, readonly ChapterRow[]>): readonly Series[] {
	return Array.filter(Series.literals, series => Array.isReadonlyArrayNonEmpty(shelves[series]))
}

// The chapter to pick up in a series: the newest one part read, else the one after the newest opened, else the newest.
export function resumeOf(rows: readonly ChapterRow[]) {
	return pipe(
		Array.findFirst(rows, row => row.state === 'reading'),
		Option.orElse(() => Array.findLast(rows, Struct.get('fresh'))),
		Option.orElse(() => Array.head(rows))
	)
}

// The series to pick up first: the first with a chapter part read, else the first listed.
export function resumeSeries(shelves: Record<Series, readonly ChapterRow[]>) {
	const listed = listedSeries(shelves)
	return pipe(
		listed,
		Array.findFirst(series => Array.some(shelves[series], row => row.state === 'reading')),
		Option.orElse(() => Array.head(listed))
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
		encode: SchemaGetter.transform(mark => Tuple.make(mark.done ? 'read' : 'unread', ':', mark.key))
	})
)

export function markTurn(library: Library, places: Places, progress: Progress, mark: MarkChoice) {
	const chapter = Option.getOrUndefined(HashMap.get(library.entries, mark.key))
	const state = {canMark: true, places, positions: progress.positions}
	if (Predicate.isUndefined(chapter) || markState(chapter, state) !== 'ready') return undefined
	if (Option.exists(positionOf(chapter, state), Struct.get('done')) === mark.done) return undefined
	return PlannedSave.make({
		base: baseOf(progress, mark.key),
		intent: ReadingIntent.cases.Mark.make({chapter: mark.key, read: mark.done}),
		pages: chapter.pageCount
	}) satisfies PlannedSave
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
	const latest = newestOpened(
		pipe(
			entries,
			Array.filter(chapter => Position.reading(positionOf(chapter, saved)) !== 'unread'),
			Array.map(Struct.get('number'))
		)
	)
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const cached = previous?.rows[index]
		const mark = markState(chapter, saved)
		const fresh = isNewRelease(Position.reading(progress), chapter.number, latest)
		if (
			Predicate.isNotUndefined(cached) &&
			previous?.now === now &&
			cached.fresh === fresh &&
			Predicate.isNotUndefined(cached.mark) === Predicate.isNotUndefined(mark) &&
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
		search: {
			// The chapter open in the reader.
			chapter: Schema.OptionFromOptional(ChapterNumberFromString),
			// The chapter the web's detail shows while none is open in the reader; none shows the chapter to pick up.
			selected: Schema.OptionFromOptional(ChapterNumberFromString),
			series: Schema.OptionFromOptional(Series)
		}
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
		Option.map(route.search.chapter, number => ChapterIdentity.make({number, series: seriesOf(route)}))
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
