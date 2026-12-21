import {
	DateTime,
	Effect,
	Array,
	Filter,
	Function,
	HashMap,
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

import {countFormat, dayOf, noneYetOf, readingOf} from '@deslop/components/format'
import {sections} from '@deslop/components/sections'
import type {Section} from '@deslop/components/sections'

import {
	ChapterNumberFromString,
	type ChapterNumber,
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
	chapterTitle,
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
export const NO_CHAPTERS = noneYetOf('chapters')
// What the search field says it finds, on the web's bar and the iPhone's.
export const SEARCH_CHAPTERS = 'Search chapters'
export function loadingChapter(number: number) {
	return readingOf(chapterTitle(number))
}

// The series as a glyph where a cover is missing or failed: a scroll for the manga and an eye for the webcomic.
export const SERIES_GLYPHS = {manga: 'scroll', webcomic: 'eye'} as const

// What the list shows: both series together, OPM's home, or one series alone.
export type SectionId = typeof SectionId.Type
export const SectionId = Schema.Literals(['chapters', ...Series.literals])

// OPM's sections, declared once: the web's sidebar, the iPhone's section menu, the G jumps and the empty states read them. The home lists both series in one list; each series is its own section too.
export const SECTIONS = sections([
	{id: 'chapters', key: 'c', label: 'Chapters', symbol: 'book.closed.fill'},
	{id: 'manga', key: 'm', label: SERIES_NAMES.manga, symbol: SERIES_GLYPHS.manga},
	{id: 'webcomic', key: 'w', label: SERIES_NAMES.webcomic, symbol: SERIES_GLYPHS.webcomic}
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
		// A chapter newer than any opened and not opened itself.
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

// The rows a section lists, newest first: both series together on the home, by the day each came out; a series' own chapters keep their order on the same day.
export function sectionRows(shelves: Record<Series, readonly ChapterRow[]>, section: SectionId) {
	if (section !== 'chapters') return shelves[section]
	return pipe(
		[...postedTimes(shelves.manga), ...postedTimes(shelves.webcomic)],
		Array.sortWith(Struct.get('at'), Order.flip(Order.Number)),
		Array.map(Struct.get('row'))
	)
}

// The word the pinned row leads with.
export const CONTINUE = 'Continue'

// The chapter to pick up: the newest one part read. None while nothing is part read, as what is new already leads.
export function resumeOf(rows: readonly ChapterRow[]) {
	return Array.findFirst(rows, row => row.state === 'reading')
}

// A section's list: the chapter part read pinned on top, then what is new, then the rest; each chapter once. A search lists what it matches across both series instead.
export function shelfOf(shelves: Record<Series, readonly ChapterRow[]>, section: SectionId, query: string) {
	if (String.isNonEmpty(String.trim(query))) {
		return {
			earlier: [],
			found: Option.some(matchingChapters(sectionRows(shelves, 'chapters'), query)),
			fresh: [],
			pinned: Option.none()
		}
	}
	const rows = sectionRows(shelves, section)
	const pinned = resumeOf(rows)
	const [fresh, earlier] = pipe(
		rows,
		Array.filter(row => !Option.exists(pinned, found => found === row)),
		Array.partition(Filter.fromPredicate(Struct.get('fresh')))
	)
	return {earlier, found: Option.none<readonly ChapterRow[]>(), fresh, pinned}
}

// How many chapters are new in a section, for its line in the sidebar and the menu.
export function freshCount(shelves: Record<Series, readonly ChapterRow[]>, section: SectionId) {
	return Array.countBy(sectionRows(shelves, section), Struct.get('fresh'))
}

// How many chapters are new, as a group, a section or the head line says it: `2 new`.
export function newCount(count: number) {
	return `${countFormat.format(count)} new`
}

// A section's count of new chapters, none while it has none.
export function newOf(shelves: Record<Series, readonly ChapterRow[]>, section: SectionId) {
	const fresh = freshCount(shelves, section)
	return Option.liftPredicate(newCount(fresh), () => fresh > 0)
}

// A section tab's compact new-chapter figure (digits only), so narrow bottom bars never crowd.
export function newFigure(shelves: Record<Series, readonly ChapterRow[]>, section: SectionId) {
	const fresh = freshCount(shelves, section)
	return Option.liftPredicate(countFormat.format(fresh), () => fresh > 0)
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
