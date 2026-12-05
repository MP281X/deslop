import {Effect, Array, Boolean, Function, HashMap, Number, Option, Order, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {Route} from 'effect/ui'

import type {ToolbarMenuItem} from '@deslop/components/model'
import {dayOf, isSameDay} from '@deslop/runtime/shared/format'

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
	active: boolean,
	mark: boolean,
	fresh: boolean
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
		onSome: at => Boolean.match(isSameDay(at, now), {onFalse: () => dayOf(at, now), onTrue: Function.constant('Today')})
	})
	return {
		active,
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
		fresh,
		mark: Boolean.match(mark, {
			onFalse: Function.constUndefined,
			onTrue: () => {
				const key = keyOf(entry)
				if (!done) return {id: `read:${key}`, label: 'Read', symbol: 'checkmark'} satisfies ToolbarMenuItem
				return {id: `unread:${key}`, label: 'Unread', symbol: 'xmark'} satisfies ToolbarMenuItem
			}
		}),
		muted: done,
		note: pipe([date, progress?.text ?? pages], Array.filter(String.isNonEmpty), Array.join(' · ')),
		number: `${entry.number}`,
		progress,
		// How far into the chapter the saved page is: none before it was opened, all of it once read.
		ratio: Boolean.match(done, {onFalse: () => progress?.ratio ?? 0, onTrue: Function.constant(1)}),
		series: entry.series,
		state: Boolean.match(done, {
			onFalse: () =>
				Option.match(Option.fromUndefinedOr(progress), {
					onNone: () => `${entry.pageCount} pages`,
					onSome: point => `Page ${String.replace(point.text, '/', ' of ')}`
				}),
			onTrue: Function.constant('Read')
		})
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

const foundChapters = new WeakMap<readonly ChapterRow[], {query: string; rows: readonly ChapterRow[]}>()

export function findChapters(chapters: readonly ChapterRow[], query: string) {
	if (String.isEmpty(query)) return chapters
	const previous = foundChapters.get(chapters)
	if (previous?.query === query) return previous.rows
	// Only what a row shows: its chapter number and its date, never the arc its title hides.
	const rows = Array.filter(
		chapters,
		row =>
			String.includes(String.toLowerCase(row.data.title), query) || String.includes(String.toLowerCase(row.date), query)
	)
	foundChapters.set(chapters, {query, rows})
	return rows
}

export type Selection = {
	readonly current?: ChapterNumber
	readonly canMark?: boolean
	readonly places: Places
	readonly positions: Progress['positions']
}
function positionOf(chapter: ChapterEntry, state: Selection) {
	const key = keyOf(chapter)
	return Option.orElse(
		pipe(
			state.places,
			HashMap.get(key),
			Option.filter(place => place.stale !== true),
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
		state.canMark === true &&
		chapter.pageCount > 0 &&
		!pipe(
			state.places,
			HashMap.get(keyOf(chapter)),
			Option.exists(place => place.mark === true)
		)
	)
}

export function markTurn(library: Library, places: Places, progress: Progress, id: string) {
	const prefix = pipe(
		id,
		String.startsWith('unread:'),
		Boolean.match({onFalse: Function.constant('read:'), onTrue: Function.constant('unread:')})
	)
	if (!String.startsWith(id, prefix)) return undefined
	const key = ChapterKey.make(String.slice(id, prefix.length))
	const chapter = Option.getOrUndefined(HashMap.get(library.entries, key))
	const state = {canMark: true, places, positions: progress.positions}
	if (chapter === undefined || !canMark(chapter, state)) return undefined
	const done = prefix === 'read:'
	const point = Option.getOrUndefined(HashMap.get(progress.positions, key))
	if (Option.exists(positionOf(chapter, state), position => position.done) === done) return undefined
	return {
		base: {epoch: progress.epoch, version: point?.version ?? 0},
		mark: true,
		position: {
			done,
			number: chapter.number,
			page: Boolean.match(done, {onFalse: Function.constant(0), onTrue: () => chapter.pageCount - 1}),
			series: chapter.series
		}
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
		previous.current === saved.current &&
		previous.canMark === saved.canMark &&
		previous.places === saved.places &&
		previous.positions === saved.positions
	) {
		return previous.rows
	}
	const latest = newestOpened(entries, saved)
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const active = chapter.number === saved.current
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
		return rowOf(chapter, now, progress, active, mark, fresh)
	})
	cachedRows.set(entries, {...saved, now, rows})
	return rows
}

// How far into a chapter the saved place is, for the rail's ring and the header: the page and how much of the chapter is behind it. Without a chapter named it is the newest one opened.
export function placeOf(library: Library, series: Series, saved: Selection, number?: ChapterNumber) {
	return pipe(
		Option.orElse(Option.fromUndefinedOr(number), () => newestOpened(library[series], saved)),
		Option.flatMap(chosen => HashMap.get(library.entries, keyOf({number: chosen, series}))),
		Option.filter(chapter => chapter.pageCount > 0),
		Option.map(chapter => {
			const position = Option.getOrUndefined(positionOf(chapter, saved))
			if (position === undefined) return {count: chapter.pageCount, fill: 0, number: chapter.number, page: 0}
			const page = Number.min(position.page + 1, chapter.pageCount)
			return {
				count: chapter.pageCount,
				fill: Boolean.match(position.done, {onFalse: () => page / chapter.pageCount, onTrue: Function.constant(1)}),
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
			chapter: Schema.optional(ChapterNumberFromString),
			pane: Schema.optional(Schema.Literal('chapters')),
			series: Schema.optional(Series)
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
	return libraryOf(route).search.pane === 'chapters'
}

export function seriesOf(route: OpmRoute) {
	return libraryOf(route).search.series ?? 'manga'
}

export function targetOf(route: OpmRoute) {
	if (!OpmRoute.isAnyOf(['Library'])(route) || route.search.chapter === undefined) return undefined
	return {number: route.search.chapter, series: seriesOf(route)} satisfies ChapterIdentity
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
			path: OpmRoute.print(OpmRoute.Library({params: {}, search: {chapter: parts[4], series: parts[2]}}))
		}))
}
