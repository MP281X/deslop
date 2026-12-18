import {
	DateTime,
	Effect,
	Array,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Route} from 'effect/ui'

import {dayOf, isSameDay, noneYetOf} from '@deslop/components/format'
import {sections} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'

import {
	ChapterNumberFromString,
	Series,
	ChapterEntry,
	ChapterKey,
	isNewRelease,
	newestOpened,
	keyOf,
	readingAt,
	Position,
	ChapterIdentity,
	SERIES_NAMES,
	type SeriesLatest
} from '#chapters/contract.ts'
import {CHAPTER_STATES, PlaceState, pageLine, shownReading} from '#chapters/shared.ts'
import type {Progress, Places} from '#chapters/shared.ts'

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

// What the chapters' pane and reader say, as the web says them.
export const CHAPTERS_FAILED = 'Couldn’t load chapters'
export const NO_CHAPTERS = noneYetOf('chapters')
export function loadingChapter(number: number) {
	return `Loading chapter ${number}`
}
export function unloaded(title: string) {
	return `Couldn’t load ${title}`
}

// The series as a glyph where a cover is missing or failed: a scroll for the manga and an eye for the webcomic.
export const SERIES_GLYPHS = {manga: 'scroll', webcomic: 'eye'} as const

// OPM's sections are its series, declared once: the web's sidebar, the iPhone's section menu and the G jumps read them.
export const SECTIONS = sections([
	{id: 'manga', key: 'm', label: SERIES_NAMES.manga, symbol: SERIES_GLYPHS.manga},
	{id: 'webcomic', key: 'w', label: SERIES_NAMES.webcomic, symbol: SERIES_GLYPHS.webcomic}
] as const satisfies readonly Section<Series>[])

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
	options: {readonly fresh: boolean}
) {
	const done = Option.exists(reading, Struct.get('done'))
	const progress = pipe(
		reading,
		Option.filter(position => entry.pageCount !== 0 && !position.done),
		Option.map(position => {
			const page = Number.min(Number.increment(position.page), entry.pageCount)
			return {line: pageLine(page, entry.pageCount), page, ratio: page / entry.pageCount}
		}),
		Option.getOrUndefined
	)
	const date = Option.match(entry.postedAt, {
		onNone: Function.constant(''),
		onSome: at => (isSameDay(at, now) ? 'Today' : dayOf(at, now))
	})
	const title = `Chapter ${entry.number}`
	const name = String.trim(entry.title)
	const named = String.isNonEmpty(name) && name !== title
	const state = stateOf({done, fresh: options.fresh, reading: Predicate.isNotUndefined(progress)})
	return {
		cover: Option.getOrUndefined(entry.cover),
		data: {id: ChapterIdentity.format(entry), number: entry.number, title},
		date,
		// A chapter newer than any opened and not opened itself.
		fresh: options.fresh,
		identity: keyOf(entry),
		indicator: CHAPTER_STATES[state].state,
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
		// What VoiceOver and the web's link say for the row: the chapter once, its state and where it stands.
		spoken: pipe(
			[title, named ? name : '', CHAPTER_STATES[state].label, progress?.line ?? date],
			Array.filter(String.isNonEmpty),
			Array.join(', ')
		),
		state,
		status: CHAPTER_STATES[state].label
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

// latest_chapters' answer as the chapter list's screen model, one per series: its newest chapter and where to pick up, the rows the library draws for them. The answer carries no cover, so each row shows its series' glyph.
export function latestShelves(shelves: readonly SeriesLatest[], now: DateTime.Utc) {
	return Array.map(shelves, shelf => {
		const rows = Array.map(Array.getSomes([shelf.latest, shelf.resume]), chapter =>
			rowOf(
				ChapterEntry.make({
					cover: Option.none(),
					number: chapter.number,
					pageCount: chapter.pages,
					postedAt: Option.flatMap(chapter.posted, DateTime.make),
					series: chapter.series,
					title: chapter.title
				}),
				now,
				chapter.reading === 'unread'
					? Option.none()
					: Option.some(Position.make({done: chapter.reading === 'read', page: chapter.page})),
				{fresh: chapter.reading === 'unread' && shelf.newer > 0}
			)
		)
		return {
			chapters: {empty: Array.isReadonlyArrayEmpty(rows), rows},
			failedArt: HashSet.empty<string>(),
			series: shelf.series
		}
	})
}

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

// The chapters a search names: by number, as `214` or `Chapter 214`, or by a word of their name; every chapter for an empty search.
export function matchingChapters(rows: readonly ChapterRow[], query: string) {
	const words = String.toLowerCase(String.trim(query))
	if (String.isEmpty(words)) return rows
	return Array.filter(rows, row =>
		Array.some([row.data.title, row.name, row.number], text => String.includes(String.toLowerCase(text), words))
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

export type Selection = {readonly places: Places; readonly positions: Progress['positions']}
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

type Rows = Selection & {now: DateTime.Utc; rows: readonly ChapterRow[]}
const cachedRows = new WeakMap<readonly ChapterEntry[], Rows>()

// Image, gesture and layout messages don't derive the catalogue again. Progress only reshapes rows whose position changed.
export function libraryRows(library: Library, series: Series, now: DateTime.Utc, saved: Selection) {
	const entries = library[series]
	const previous = cachedRows.get(entries)
	if (previous?.now === now && previous.places === saved.places && previous.positions === saved.positions) {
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

		const fresh = isNewRelease(Position.reading(progress), chapter.number, latest)
		if (Predicate.isNotUndefined(cached) && previous?.now === now && cached.fresh === fresh) {
			if (Option.getOrUndefined(positionOf(chapter, previous)) === Option.getOrUndefined(progress)) return cached
		}
		return rowOf(chapter, now, progress, {fresh})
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
