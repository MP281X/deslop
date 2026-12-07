import {Effect, Array, DateTime, Equal, Function, HashMap, Number, Option, Order, Schema, String, pipe} from 'effect'

import {Route} from 'effect/ui'

import type {ToolbarMenuItemOptions} from '@deslop/components/model'
import {dayOf, isSameDay} from '@deslop/runtime/shared/format'

import {ChapterNumberFromString, Series, ChapterEntry, ChapterKey, keyOf} from '#chapters/contract.ts'
import type {ChapterIdentity, ChapterNumber, Position, ReadingTurn} from '#chapters/contract.ts'
import type {Progress, Places} from '#chapters/shared.ts'

const DAY = 86_400_000
const DAYS = {'7d': 7, '30d': 30} as const satisfies Record<Range, number>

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
	options: {readonly active: boolean; readonly fresh: boolean; readonly mark: boolean}
) {
	const done = Option.exists(reading, position => position.done)
	const pages = `${entry.pageCount} p`
	const progress = pipe(
		reading,
		Option.filter(position => entry.pageCount !== 0 && !position.done && position.page > 0),
		Option.map(position => {
			const page = Number.min(position.page + 1, entry.pageCount)
			return {ratio: page / entry.pageCount, text: `${page}/${entry.pageCount}`}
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
		active: options.active,
		arc: entry.title,
		cover: Option.getOrUndefined(entry.cover),
		data: {
			id: keyOf(entry),
			line: entry.title,
			summary: date,
			title: `Chapter ${entry.number}`,
			trailing: progress?.text ?? pages
		},
		date,
		// A chapter newer than any opened and not opened itself.
		fresh: options.fresh,
		mark: options.mark ? toggle : undefined,
		muted: done,
		note: pipe([date, progress?.text ?? pages], Array.filter(String.isNonEmpty), Array.join(' · ')),
		number: `${entry.number}`,
		progress,
		// How far into the chapter the saved page is: none before it was opened, all of it once read.
		ratio: done ? 1 : (progress?.ratio ?? 0),
		series: entry.series,
		state: done
			? 'Read'
			: Option.match(Option.fromUndefinedOr(progress), {
					onNone: () => `${entry.pageCount} pages`,
					onSome: point => `Page ${String.replace(point.text, '/', ' of ')}`
				})
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

export type Selection = {
	readonly canMark: boolean
	readonly current: Option.Option<ChapterNumber>
	readonly places: Places
	readonly positions: Progress['positions']
}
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

export function markTurn(library: Library, places: Places, progress: Progress, id: string) {
	const prefix = String.startsWith(id, 'unread:') ? 'unread:' : 'read:'
	if (!String.startsWith(id, prefix)) return undefined
	const key = ChapterKey.make(String.slice(id, prefix.length))
	const chapter = Option.getOrUndefined(HashMap.get(library.entries, key))
	const state = {canMark: true, current: Option.none(), places, positions: progress.positions}
	if (chapter === undefined || !canMark(chapter, state)) return undefined
	const done = prefix === 'read:'
	const point = Option.getOrUndefined(HashMap.get(progress.positions, key))
	if (Option.exists(positionOf(chapter, state), position => position.done) === done) return undefined
	return {
		base: {epoch: progress.epoch, version: point?.version ?? 0},
		mark: Option.some<true>(true),
		position: {done, number: chapter.number, page: done ? chapter.pageCount - 1 : 0, series: chapter.series}
	} satisfies ReadingTurn
}

type Rows = Selection & {now: DateTime.Utc; rows: readonly ChapterRow[]}
const cachedRows = new WeakMap<readonly ChapterEntry[], Rows>()

// Image, gesture and layout messages don't derive the catalogue again. Progress only reshapes rows whose position changed.
export function libraryRows(library: Library, series: Series, now: DateTime.Utc, saved: Selection) {
	const entries = library[series]
	const previous = cachedRows.get(entries)
	if (
		previous?.now === now &&
		Equal.equals(previous.current, saved.current) &&
		previous.canMark === saved.canMark &&
		previous.places === saved.places &&
		previous.positions === saved.positions
	) {
		return previous.rows
	}
	const latest = newestOpened(entries, saved)
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const active = Option.contains(saved.current, chapter.number)
		const cached = previous?.rows[index]
		const mark = canMark(chapter, saved)
		const fresh = Option.isNone(progress) && Option.exists(latest, number => chapter.number > number)
		if (
			cached !== undefined &&
			previous?.now === now &&
			cached.active === active &&
			cached.fresh === fresh &&
			(cached.mark !== undefined) === mark
		) {
			if (Option.getOrUndefined(positionOf(chapter, previous)) === Option.getOrUndefined(progress)) return cached
		}
		return rowOf(chapter, now, progress, {active, fresh, mark})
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
			if (position === undefined) return {count: chapter.pageCount, fill: 0, number: chapter.number, page: 0}
			const page = Number.min(position.page + 1, chapter.pageCount)
			return {
				count: chapter.pageCount,
				fill: position.done ? 1 : page / chapter.pageCount,
				number: chapter.number,
				page
			}
		})
	)
}

export type OpmRoute = typeof OpmRoute.Type
export const OpmRoute = Route.union({
	Library: Route.make('/', {
		search: {
			chapter: Schema.OptionFromOptional(ChapterNumberFromString),
			pane: Schema.OptionFromOptional(Schema.Literal('chapters')),
			series: Schema.OptionFromOptional(Series)
		}
	}),
	NotFound: Route.make('/*')
})

export function libraryOf(route: OpmRoute) {
	if (OpmRoute.isAnyOf(['Library'])(route)) return route
	return OpmRoute.Library({params: {}, search: {}})
}

// Whether the list of every chapter was asked for, rather than the home of covers.
export function listedOf(route: OpmRoute) {
	return Option.contains(libraryOf(route).search.pane, 'chapters')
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

// The ranges of the home's chart, in days.
export type Range = typeof Range.Type
export const Range = Schema.Literals(['7d', '30d'])

const dayLabel = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short', timeZone: 'UTC'})

// How many chapters each day of the range brought, oldest first and today last, with the number of the first day.
export function releasesOver(library: Library, now: DateTime.Utc, range: Range) {
	const length = DAYS[range]
	const first = Math.floor(DateTime.toEpochMillis(now) / DAY) - (length - 1)
	const days = Array.getSomes(
		Array.map(Array.fromIterable(HashMap.values(library.entries)), entry =>
			Option.map(entry.postedAt, at => Math.floor(DateTime.toEpochMillis(at) / DAY) - first)
		)
	)
	return {
		counts: Array.makeBy(length, at => Array.countBy(days, day => day === at)),
		first,
		labels: Array.makeBy(length, at => dayLabel.format((first + at) * DAY))
	}
}
