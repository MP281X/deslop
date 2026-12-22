import type {HashSet} from 'effect'
import {
	DateTime,
	Effect,
	Equal,
	Array,
	Filter,
	Function,
	HashMap,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Route} from 'effect/ui'

import {countFormat, dayOf, noneYetOf, readingOf} from '@deslop/components/format'
import {sections, type Section} from '@deslop/components/sections'

import {
	ChapterNumberFromString,
	type ChapterNumber,
	Series,
	ChapterEntry,
	ChapterKey,
	isNewRelease,
	lastFinished,
	keyOf,
	type ProgressPoint,
	Position,
	ChapterIdentity,
	SERIES_NAMES,
	chapterTitle,
	type SeriesLatest
} from '#chapters/contract.ts'
import {CHAPTER_STATES, PlaceState, pageLine, shownReading} from '#chapters/shared.ts'
import type {Place, Places, Progress} from '#chapters/shared.ts'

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
export const NO_CHAPTERS = noneYetOf('chapters')
export const LOADING_CHAPTERS = readingOf('chapters')
// What the search field says it finds, in the web command bar.
export const SEARCH_CHAPTERS = 'Search chapters'
export function loadingChapter(number: number) {
	return readingOf(chapterTitle(number))
}

// The series as a glyph, where a cover is missing or failed: a bound book for the manga and a scroll for the webcomic, which reads down one long strip.
export const SERIES_GLYPHS = {manga: 'book.closed.fill', webcomic: 'scroll'} as const

// What the list shows: both series together, OPM's home, or one series alone.
export type SectionId = typeof SectionId.Type
export const SectionId = Schema.Literals(['chapters', ...Series.literals])

export const SECTIONS = sections([{id: 'chapters', key: 'c', label: 'Chapters', symbol: 'book.closed.fill'}])
export const CHAPTERS = SECTIONS[0]

// The same series choices drive the Duo's sidebar and the web list's inline filter.
export const FILTERS = sections([
	{...CHAPTERS, label: 'All'},
	{id: 'manga', key: 'm', label: SERIES_NAMES.manga, symbol: SERIES_GLYPHS.manga},
	{id: 'webcomic', key: 'w', label: 'Web', symbol: SERIES_GLYPHS.webcomic}
] as const satisfies readonly Section<SectionId>[])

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

// One status for a row: new, not started, part read or read.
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
			return {line: pageLine(page, entry.pageCount), page}
		}),
		Option.getOrUndefined
	)
	const date = Option.match(entry.postedAt, {onNone: Function.constant(''), onSome: at => dayOf(at, now)})
	const title = chapterTitle(entry.number)
	const name = String.trim(entry.title)
	const named = String.isNonEmpty(name) && name !== title
	const state = stateOf({done, fresh: options.fresh, reading: Predicate.isNotUndefined(progress)})
	// The state word leads the line, as "Page 7 of 15" while part read; then the chapter's own name, its series and the day it came out.
	const word = progress?.line ?? CHAPTER_STATES[state].label
	const subtitle = named ? name : ''
	const facts = Array.filter([subtitle, SERIES_NAMES[entry.series], date], String.isNonEmpty)
	const progressRatio =
		Predicate.isNotUndefined(progress) && entry.pageCount > 0
			? Number.clamp(progress.page / entry.pageCount, {maximum: 1, minimum: 0})
			: undefined
	const progressShort = Predicate.isNotUndefined(progress)
		? `${countFormat.format(progress.page)}/${countFormat.format(entry.pageCount)}`
		: undefined
	return {
		cover: Option.getOrUndefined(entry.cover),
		data: {id: ChapterIdentity.format(entry), number: entry.number, title},
		date,
		facts,
		// Unread and after the last chapter finished in its series.
		fresh: options.fresh,
		identity: keyOf(entry),
		line: Array.join([word, ...facts], ' · '),
		muted: done,
		// The chapter's own name, or its number alone where the source gives none.
		name: named ? name : title,
		number: `${entry.number}`,
		// When it came out, which orders the two series in one list.
		posted: entry.postedAt,
		progress,
		progressRatio,
		progressShort,
		series: entry.series,
		// What VoiceOver and the web's link say for the row: the chapter once, then its line.
		spoken: Array.join([title, word, ...facts], ', '),
		state,
		subtitle,
		word
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

// Quiet facts under or beside a chapter's title: omit the series name when the section already filters to it.
export function rowMeta(chapter: ChapterRow, section: SectionId) {
	return pipe(
		[chapter.subtitle, section === 'chapters' ? SERIES_NAMES[chapter.series] : '', chapter.date],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
}

// latest_chapters' answer as the MCP view's model, one per series: its count of new chapters, its newest chapter and where to pick up, as the rows the list draws them. The answer carries no cover, so each row shows its series' glyph.
export function latestShelves(shelves: readonly SeriesLatest[], now: DateTime.Utc) {
	return Array.map(shelves, shelf => ({
		chapters: Array.map(Array.getSomes([shelf.latest, shelf.resume]), chapter =>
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
		),
		label: SERIES_NAMES[shelf.series],
		newer: shelf.newer,
		series: shelf.series
	}))
}

// The chapters a search names: by number, as `214` or `Chapter 214`, or by a word of their name; every chapter for an empty search.
export function matchingChapters(rows: readonly ChapterRow[], query: string) {
	const words = String.toLowerCase(String.trim(query))
	if (String.isEmpty(words)) return rows
	return Array.filter(rows, row =>
		Array.some([row.data.title, row.name, row.number, SERIES_NAMES[row.series]], text =>
			String.includes(String.toLowerCase(text), words)
		)
	)
}

// What a search found, under each series it found chapters in, each group named and counted the way every app groups its results.
export function foundGroups(rows: readonly ChapterRow[]) {
	const bySeries = Array.groupBy(rows, Struct.get('series'))
	return Array.flatMap(Series.literals, series =>
		Option.match(Option.fromUndefinedOr(bySeries[series]), {
			onNone: () => [],
			onSome: found => [{key: series, label: SERIES_NAMES[series], rows: found}]
		})
	)
}

// When each chapter came out, for ordering newest first: an undated one sits with the dated chapter before it in its series, so a new chapter without a date never sinks below the other series; an archive older than any date sorts last.
function postedTimes(rows: readonly ChapterRow[]) {
	const [, oldestFirst] = Array.mapAccum(Array.reverse(rows), 0, (last, row) => {
		const at = Option.match(row.posted, {onNone: Function.constant(last), onSome: DateTime.toEpochMillis})
		return Tuple.make(at, {at, row})
	})
	return Array.reverse(oldestFirst)
}

export type Shelves = Record<Series, readonly ChapterRow[]>
const cachedHome = new WeakMap<Shelves['manga'], {rows: readonly ChapterRow[]; webcomic: Shelves['webcomic']}>()

// The rows a section lists, newest first: both series together on the home, by the day each came out; a series' own chapters keep their order on the same day. The same rows are the same list.
export function sectionRows(shelves: Shelves, section: SectionId) {
	if (section !== 'chapters') return shelves[section]
	const cached = cachedHome.get(shelves.manga)
	if (cached?.webcomic === shelves.webcomic) return cached.rows
	const rows = pipe(
		[...postedTimes(shelves.manga), ...postedTimes(shelves.webcomic)],
		Array.sortWith(Struct.get('at'), Order.flip(Order.Number)),
		Array.map(Struct.get('row'))
	)
	cachedHome.set(shelves.manga, {rows, webcomic: shelves.webcomic})
	return rows
}

// The word the pinned row leads with.
export const CONTINUE = 'Continue'

// The chapter to pick up: the newest one part read. None while nothing is part read, as what is new already leads.
export function resumeOf(rows: readonly ChapterRow[]) {
	return Array.findFirst(rows, row => row.state === 'reading')
}

export type Shelf = {
	readonly earlier: readonly ChapterRow[]
	readonly found: Option.Option<readonly ChapterRow[]>
	readonly fresh: readonly ChapterRow[]
	readonly pinned: Option.Option<ChapterRow>
}
const cachedShelves = new WeakMap<readonly ChapterRow[], {query: string; shelf: Shelf}>()

function shelve(rows: readonly ChapterRow[], query: string) {
	if (String.isNonEmpty(query)) {
		return {
			earlier: [],
			found: Option.some(matchingChapters(rows, query)),
			fresh: [],
			pinned: Option.none()
		} satisfies Shelf
	}
	const pinned = resumeOf(rows)
	const [fresh, earlier] = pipe(
		rows,
		Array.filter(row => !Option.exists(pinned, found => found === row)),
		Array.partition(Filter.fromPredicate(Struct.get('fresh')))
	)
	return {earlier, found: Option.none(), fresh, pinned} satisfies Shelf
}

// A section's list: the chapter part read pinned on top, then what is new, then the rest; each chapter once. A search lists what it matches across both series instead. The same rows and search are the same shelf, so a list drawn from it is not drawn again.
export function shelfOf(shelves: Shelves, section: SectionId, query: string) {
	const searched = String.trim(query)
	const rows = sectionRows(shelves, String.isNonEmpty(searched) ? 'chapters' : section)
	const cached = cachedShelves.get(rows)
	if (cached?.query === searched) return cached.shelf
	const shelf: Shelf = shelve(rows, searched)
	cachedShelves.set(rows, {query: searched, shelf})
	return shelf
}

type Grid = {readonly failedArt: HashSet.HashSet<string>; readonly rows: readonly ChapterRow[]}
const cachedGrids = new WeakMap<Shelf, Grid>()

// A shelf as one run of covers, in the order it lists them, without the art that failed. The same shelf and failures are the same run, so a page turned over the grid does not gather thousands of covers again.
export function gridOf(shelf: Shelf, failedArt: Grid['failedArt']) {
	const cached = cachedGrids.get(shelf)
	if (cached?.failedArt === failedArt) return cached.rows
	// By name in a record, as hashing the address of every cover is slow on a phone.
	const failed = Record.fromIterableBy(failedArt, Function.identity)
	const rows = Array.map([...Option.toArray(shelf.pinned), ...shelf.fresh, ...shelf.earlier], row =>
		Predicate.isNotUndefined(row.cover) && Record.has(failed, row.cover) ? {...row, cover: undefined} : row
	)
	cachedGrids.set(shelf, {failedArt, rows})
	return rows
}

// How many of a series' chapters are new.
export function newIn(rows: readonly ChapterRow[]) {
	return Array.countBy(rows, Struct.get('fresh'))
}

export function newCount(count: number) {
	return `${countFormat.format(count)} new`
}

export type Selection = {readonly places: Places; readonly positions: Progress['positions']}

// Whether two hold the very same value, without comparing what is in it.
function sameValue<Value>(one: Option.Option<Value>, other: Option.Option<Value>) {
	return Option.getOrUndefined(one) === Option.getOrUndefined(other)
}

// Where one chapter stands, with what it was read from.
type Mark = {
	readonly place: Option.Option<Place>
	readonly point: Option.Option<ProgressPoint>
	readonly reading: Option.Option<Position>
}
type Rows = Selection & {
	readonly finished: Option.Option<ChapterNumber>
	readonly marks: readonly Mark[]
	readonly rows: readonly ChapterRow[]
	readonly today: string
}
const cachedRows = new WeakMap<readonly ChapterEntry[], Rows>()

// Image, gesture and layout messages don't derive the catalogue again. Progress only reshapes rows whose position changed, and the clock only on a new day. A save that moves no row leaves the same list, so nothing drawn from it is drawn again.
export function libraryRows(library: Library, series: Series, now: DateTime.Utc, saved: Selection) {
	const entries = library[series]
	const today = dayOf(now, now)
	const previous = cachedRows.get(entries)
	const kept = previous?.today === today ? previous : undefined
	if (kept?.places === saved.places && kept.positions === saved.positions) return kept.rows
	const marks = Array.map(entries, (chapter, index) => {
		// A row keeps its key, whose hash is worked out once.
		const key = previous?.rows[index]?.identity ?? keyOf(chapter)
		const was = previous?.marks[index]
		const place = HashMap.get(saved.places, key)
		// Most saves move no point, and a map of thousands is slow to ask on a phone.
		const point =
			Predicate.isNotUndefined(was) && previous?.positions === saved.positions
				? was.point
				: HashMap.get(saved.positions, key)
		if (Predicate.isNotUndefined(was) && sameValue(was.place, place) && sameValue(was.point, point)) return was
		// The reader moves immediately. The shelf reports a finish only once acknowledged.
		const committed = Option.filter(place, found => PlaceState.isAnyOf(['Saved'])(found.state))
		const reading = shownReading(committed, Option.flatMap(point, Struct.get('reading')))

		return {
			place,
			point,
			reading: Predicate.isNotUndefined(was) && Equal.equals(was.reading, reading) ? was.reading : reading
		} satisfies Mark
	})
	const finished = lastFinished(entries, (_, index) => Position.reading(marks[index]?.reading ?? Option.none()))
	const lasts = Equal.equals(kept?.finished, finished)
	const drawn = Array.map(entries, (chapter, index) => {
		const reading = marks[index]?.reading ?? Option.none()
		const cached = kept?.rows[index]
		const moved = kept?.marks[index]?.reading !== reading
		if (Predicate.isNotUndefined(cached) && lasts && !moved) return cached
		const fresh = isNewRelease(Position.reading(reading), chapter.number, finished)
		if (cached?.fresh === fresh && !moved) return cached
		return rowOf(chapter, now, reading, {fresh})
	})
	const rows = Array.every(drawn, (row, index) => row === kept?.rows[index]) ? (kept?.rows ?? drawn) : drawn
	cachedRows.set(entries, {...saved, finished, marks, rows, today})
	return rows
}

export type OpmRoute = typeof OpmRoute.Type
export const OpmRoute = Route.union({
	Library: Route.make('/', {
		search: {
			// The chapter open in the reader, and its series.
			chapter: Schema.OptionFromOptional(ChapterNumberFromString),
			// The series the list shows alone; none lists both, OPM's home.
			section: Schema.OptionFromOptional(Series),
			series: Schema.OptionFromOptional(Series)
		}
	}),
	NotFound: Route.make('/*')
})

export function libraryOf(route: OpmRoute) {
	if (OpmRoute.isAnyOf(['Library'])(route)) return route
	return OpmRoute.Library({params: {}, search: {}})
}

// The section the list shows: a series alone, or both on the home.
export function sectionOf(route: OpmRoute): SectionId {
	return Option.getOrElse(libraryOf(route).search.section, Function.constant<SectionId>('chapters'))
}

// A section's own address, where its list opens.
export function sectionPath(section: SectionId) {
	return OpmRoute.print(
		OpmRoute.Library({params: {}, search: {section: section === 'chapters' ? Option.none() : Option.some(section)}})
	)
}

// A chapter's address in the reader, over the section it was opened from.
export function chapterPath(chapter: {readonly number: ChapterNumber; readonly series: Series}, section: SectionId) {
	return OpmRoute.print(
		OpmRoute.Library({
			params: {},
			search: {
				chapter: Option.some(chapter.number),
				section: section === 'chapters' ? Option.none() : Option.some(section),
				series: Option.some(chapter.series)
			}
		})
	)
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
