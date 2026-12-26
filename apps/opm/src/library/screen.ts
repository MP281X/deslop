import type {HashSet} from 'effect'
import {
	DateTime,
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

import {dayOf, noneYetOf, readingOf} from '@deslop/components/format'

import {COVER_WIDTHS} from './shared.ts'

import {
	ChapterNumberFromString,
	Series,
	ChapterEntry,
	keyOf,
	ChapterIdentity,
	SERIES_NAMES,
	chapterTitle
} from '#chapters/contract.ts'
import type {ChapterKey, ChapterNumber, ProgressPoint} from '#chapters/contract.ts'
import {CHAPTER_STATES, pageLine} from '#chapters/shared.ts'
import type {Places} from '#chapters/shared.ts'

// Each series' chapters, newest first.
export class Library extends Schema.Class<Library, {readonly brand: unique symbol}>('opm/Library')({
	manga: Schema.Array(ChapterEntry),
	webcomic: Schema.Array(ChapterEntry)
}) {}

export const emptyLibrary = Library.make({manga: [], webcomic: []})

export function coverOf(library: Library, id: ChapterKey) {
	return pipe(
		library[id.series],
		Array.findFirst(chapter => chapter.number === id.number),
		Option.flatMap(Struct.get('cover'))
	)
}

// Each a step of a half wider than the one before, and past them the whole page. A browser goes on to the next only halfway there, so each says it is half a step narrower than it is, and none is ever drawn larger than it is.
export function coverSizes(cover: string) {
	return pipe(
		[
			...Array.map(COVER_WIDTHS, width => ({src: `/api/covers/${width}?${new URLSearchParams({of: cover})}`, width})),
			{src: cover, width: 2400}
		],
		Array.map(size => `${size.src} ${Number.round(size.width / Math.sqrt(1.5), 0)}w`),
		Array.join(', ')
	)
}

// What the chapters' pane says, as the web says it.
export const NO_CHAPTERS = noneYetOf('chapters')
// What the search field says it finds.
export const SEARCH_CHAPTERS = 'Search chapters'
export function loadingChapter(number: number) {
	return readingOf(chapterTitle(number))
}

// What the list shows: both series together, OPM's home, or one series alone.
export type SectionId = typeof SectionId.Type
export const SectionId = Schema.Literals(['chapters', ...Series.literals])

// The page's one name and its symbol while it is empty.
export const CHAPTERS = {label: 'Chapters', symbol: 'book.closed.fill'} as const

// The same series choices in the Duo's sidebar and the web's bar.
export const FILTERS = [
	{id: 'chapters', label: 'All'},
	{id: 'manga', label: SERIES_NAMES.manga},
	{id: 'webcomic', label: SERIES_NAMES.webcomic}
] as const satisfies readonly {id: SectionId; label: string}[]

export function indexLibrary(entries: readonly ChapterEntry[]) {
	return Library.make({
		manga: Array.filter(entries, chapter => chapter.series === 'manga'),
		webcomic: Array.filter(entries, chapter => chapter.series === 'webcomic')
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
	point: Option.Option<ProgressPoint>,
	options: {readonly fresh: boolean}
) {
	const reading = Option.map(point, Struct.get('reading'))
	const done = Option.exists(reading, Struct.get('done'))
	const progress = pipe(
		reading,
		Option.filter(position => entry.pageCount !== 0 && !position.done),
		Option.map(position => {
			const page = Number.min(Number.increment(position.page), entry.pageCount)
			return {line: pageLine(page, entry.pageCount), ratio: page / entry.pageCount}
		}),
		Option.getOrUndefined
	)
	const date = Option.match(entry.postedAt, {onNone: Function.constant(''), onSome: at => dayOf(at, now)})
	const title = chapterTitle(entry.number)
	const name = String.trim(entry.title)
	const named = String.isNonEmpty(name) && name !== title
	const state = stateOf({done, fresh: options.fresh, reading: Predicate.isNotUndefined(progress)})
	// The state word leads the line, as "Page 7 of 15" while part read; then the chapter's own name, its series and the day it came out.
	const word = progress?.line ?? CHAPTER_STATES[state]
	const facts = Array.filter([named ? name : '', SERIES_NAMES[entry.series], date], String.isNonEmpty)
	return {
		// On its cover, which may show neither: its number, after a scroll for the webcomic.
		badge: {label: `${entry.number}`, symbol: entry.series === 'webcomic' ? ('scroll' as const) : undefined},
		cover: Option.getOrUndefined(entry.cover),
		// Unread and after the last chapter finished in its series.
		fresh: options.fresh,
		id: ChapterIdentity.format(entry),
		identity: keyOf(entry),
		// The chapter's own name, or its number alone where the source gives none.
		name: named ? name : title,
		// When it came out, which orders the two series in one list.
		posted: entry.postedAt,
		progressRatio: progress?.ratio,
		// When it was last read, which chooses the chapter to pick up.
		readAt: Option.map(point, Struct.get('readAt')),
		// What VoiceOver and the web's link say for the row: the chapter once, then its line.
		spoken: Array.join([title, word, ...facts], ', '),
		state,
		title,
		// Its cover did not come and is not asked for yet.
		waits: false,
		// Whether it is new or read, or the page it is at.
		word
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

// When each chapter came out, for ordering newest first: an undated one sits with the dated chapter before it in its series, so a new chapter without a date never sinks below the other series; an archive older than any date sorts last.
function postedTimes(rows: readonly ChapterRow[]) {
	const [, oldestFirst] = Array.mapAccum(Array.reverse(rows), 0, (last, row) => {
		const at = Option.match(row.posted, {onNone: Function.constant(last), onSome: DateTime.toEpochMillis})
		return Tuple.make(at, {at, row})
	})
	return Array.reverse(oldestFirst)
}

export type Shelves = Record<Series, readonly ChapterRow[]>

// The rows a section lists, newest first: both series together on the home, by the day each came out; a series' own chapters keep their order on the same day.
function sectionRows(shelves: Shelves, section: SectionId) {
	if (section !== 'chapters') return shelves[section]
	return pipe(
		[...postedTimes(shelves.manga), ...postedTimes(shelves.webcomic)],
		Array.sortWith(Struct.get('at'), Order.flip(Order.Number)),
		Array.map(Struct.get('row'))
	)
}

type Shelf = {readonly rows: readonly ChapterRow[]; readonly searched: boolean}

function shelve(shelves: Shelves, section: SectionId, query: string) {
	const words = String.toLowerCase(query)
	if (String.isNonEmpty(words)) {
		// By number, as `214` or `Chapter 214`, or by a word of their name: the very number asked for first, the open section's before the other's.
		const [exact, others] = pipe(
			sectionRows(shelves, 'chapters'),
			Array.filter(row =>
				Array.some([row.title, row.name, row.badge.label, SERIES_NAMES[row.identity.series]], text =>
					String.includes(String.toLowerCase(text), words)
				)
			),
			Array.partition(Filter.fromPredicate(row => row.badge.label === words || String.toLowerCase(row.title) === words))
		)
		return {
			rows: [...Array.sortWith(exact, row => row.identity.series !== section, Order.Boolean), ...others],
			searched: true
		} satisfies Shelf
	}
	// Among webcomics alone, each saying so is no news.
	const rows = Array.map(sectionRows(shelves, section), row =>
		section === 'webcomic' ? {...row, badge: {...row.badge, symbol: undefined}} : row
	)
	const resumed = pipe(
		rows,
		Array.filter(row => row.state === 'reading'),
		Array.match({
			onEmpty: Option.none,
			onNonEmpty: found =>
				Option.some(Array.max(found, Order.mapInput(Option.makeOrder(DateTime.Order), Struct.get('readAt'))))
		})
	)
	const [fresh, earlier] = pipe(
		rows,
		Array.filter(row => !Option.exists(resumed, found => found === row)),
		Array.partition(Filter.fromPredicate(Struct.get('fresh')))
	)
	return {rows: [...Option.toArray(resumed), ...fresh, ...earlier], searched: false}
}

const cachedShelves = new WeakMap<Shelves['manga'], {readonly asked: readonly unknown[]; readonly shelf: Shelf}>()

// A section's covers: the part read chapter read last leads, then what is new, then the rest; each chapter once. A search lists what it matches across both series instead. A cover that is gone is left out. The same rows, search and pictures are the same shelf, so a page turned over the list does not draw it again.
export function shelfOf(
	shelves: Shelves,
	section: SectionId,
	search: string,
	pictures: {readonly failed: HashSet.HashSet<string>; readonly gone: HashSet.HashSet<string>}
) {
	const query = String.trim(search)
	const both = section === 'chapters' || String.isNonEmpty(query)
	const listed = both ? shelves.manga : shelves[section]
	const asked = [both && shelves.webcomic, section, query, pictures.failed, pictures.gone]
	const cached = cachedShelves.get(listed)
	if (Predicate.isNotUndefined(cached) && Array.every(asked, (part, at) => part === cached.asked[at])) {
		return cached.shelf
	}
	const found = shelve(shelves, section, query)
	// By name in a record, as hashing the address of every cover is slow on a phone.
	const failed = Record.fromIterableBy(pictures.failed, Function.identity)
	const gone = Record.fromIterableBy(pictures.gone, Function.identity)
	const shelf = {
		...found,
		rows: Array.map(found.rows, row => {
			if (Predicate.isUndefined(row.cover)) return row
			if (Record.has(gone, row.cover)) return {...row, cover: undefined}
			return Record.has(failed, row.cover) ? {...row, waits: true} : row
		})
	}
	cachedShelves.set(listed, {asked, shelf})
	return shelf
}

// How many of a series' chapters are new.
export function newIn(rows: readonly ChapterRow[]) {
	return Array.countBy(rows, Struct.get('fresh'))
}

type Drawn = {readonly point: Option.Option<ProgressPoint>; readonly row: ChapterRow; readonly today: string}
const drawnRows = new WeakMap<ChapterEntry, Drawn>()
type Rows = {readonly places: Places; readonly rows: readonly ChapterRow[]; readonly today: string}
const cachedRows = new WeakMap<readonly ChapterEntry[], Rows>()

// Image, gesture and layout messages don't derive the catalogue again. Progress only reshapes rows whose position changed, and the clock only on a new day. A save that moves no row leaves the same list, so nothing drawn from it is drawn again.
export function libraryRows(entries: readonly ChapterEntry[], now: DateTime.Utc, places: Places) {
	const today = dayOf(now, now)
	const kept = cachedRows.get(entries)
	if (kept?.today === today && kept.places === places) return kept.rows
	// A row keeps its key, whose hash is worked out once.
	const points = Array.map(entries, chapter =>
		HashMap.get(places, drawnRows.get(chapter)?.row.identity ?? keyOf(chapter))
	)
	const finished = Array.findFirstIndex(
		points,
		Option.exists(point => point.reading.done)
	)
	const drawn = Array.map(entries, (chapter, at) => {
		const point = points[at] ?? Option.none()
		// New while unread and after the last one finished in its series; before any is finished, none is.
		const fresh = Option.isNone(point) && Option.exists(finished, last => at < last)
		const was = drawnRows.get(chapter)
		if (was?.today === today && was.row.fresh === fresh && Equal.equals(was.point, point)) return was.row
		const row = rowOf(chapter, now, point, {fresh})
		drawnRows.set(chapter, {point, row, today})
		return row
	})
	const rows = Array.every(drawn, (row, index) => row === kept?.rows[index]) ? (kept?.rows ?? drawn) : drawn
	cachedRows.set(entries, {places, rows, today})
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

export function targetOf(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route)) return undefined
	const series = Option.getOrElse(route.search.series, Function.constant<Series>('manga'))
	return Option.getOrUndefined(Option.map(route.search.chapter, number => ChapterIdentity.make({number, series})))
}
