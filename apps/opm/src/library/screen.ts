import {Route} from '@effect/ui'

import {Effect, Array, Boolean, Function, HashMap, Number, Option, Schema, String, pipe} from 'effect'
import type {DateTime} from 'effect'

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
	mark: boolean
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
			line: pipe([entry.title, date], Array.filter(String.isNonEmpty), Array.join(' · ')),
			title: `Chapter ${entry.number}`,
			trailing: progress?.text ?? pages
		},
		date,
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
		progress,
		state: Boolean.match(done, {
			onFalse: () =>
				Option.match(Option.fromUndefinedOr(progress), {
					onNone: () => `${entry.pageCount} pages`,
					onSome: point => `Page ${String.replace('/', ' of ')(point.text)}`
				}),
			onTrue: Function.constant('Read')
		})
	}
}

export type ChapterRow = ReturnType<typeof rowOf>

export function continueChapter(rows: readonly ChapterRow[], places: Places, positions: Progress['positions']) {
	return pipe(
		rows,
		Array.reduce(Option.none<{row: ChapterRow; sequence: number; version: number}>(), (latest, row) => {
			if (row.progress === undefined) return latest
			const place = Option.getOrUndefined(HashMap.get(places, row.data.id))
			const sequence = Boolean.match(place?.stale === true, {
				onFalse: () => place?.sequence ?? -1,
				onTrue: Function.constant(-1)
			})
			const version = Option.getOrUndefined(HashMap.get(positions, row.data.id))?.version ?? 0
			if (
				Option.exists(
					latest,
					saved => saved.sequence > sequence || (saved.sequence === sequence && saved.version >= version)
				)
			) {
				return latest
			}
			return Option.some({row, sequence, version})
		}),
		Option.map(found => found.row),
		Option.getOrUndefined
	)
}

const foundChapters = new WeakMap<readonly ChapterRow[], {query: string; rows: readonly ChapterRow[]}>()

export function findChapters(chapters: readonly ChapterRow[], query: string) {
	if (String.isEmpty(query)) return chapters
	const previous = foundChapters.get(chapters)
	if (previous?.query === query) return previous.rows
	const rows = Array.filter(
		chapters,
		row =>
			String.includes(query)(String.toLowerCase(row.data.title)) || String.includes(query)(String.toLowerCase(row.arc))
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
	const prefix = Boolean.match(String.startsWith('unread:')(id), {
		onFalse: Function.constant('read:'),
		onTrue: Function.constant('unread:')
	})
	if (!String.startsWith(prefix)(id)) return undefined
	const key = ChapterKey.make(String.slice(prefix.length)(id))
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
	const rows = Array.map(entries, (chapter, index) => {
		const progress = positionOf(chapter, saved)
		const active = chapter.number === saved.current
		const cached = previous?.rows[index]
		const mark = canMark(chapter, saved)
		if (
			cached !== undefined &&
			previous?.now === now &&
			cached.active === active &&
			(cached.mark !== undefined) === mark
		) {
			if (Option.getOrUndefined(positionOf(chapter, previous)) === Option.getOrUndefined(progress)) return cached
		}
		return rowOf(chapter, now, progress, active, mark)
	})
	cachedRows.set(entries, {...saved, now, rows})
	return rows
}

export type OpmRoute = typeof OpmRoute.Type
export const OpmRoute = Route.union({
	Library: Route.make('/', {
		search: {chapter: Schema.optional(ChapterNumberFromString), series: Schema.optional(Series)}
	}),
	NotFound: Route.make('/*')
})

export function libraryOf(route: OpmRoute) {
	if (OpmRoute.isAnyOf(['Library'])(route)) return route
	return OpmRoute.Library({params: {}, search: {}})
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
