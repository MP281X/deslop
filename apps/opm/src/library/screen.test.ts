import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashMap, Option, Record, Struct, pipe} from 'effect'

import {ProgressPoint, ChapterEntry, ChapterNumber, Position, keyOf} from '#chapters/contract.ts'
import type {Series} from '#chapters/contract.ts'
import {placesOf} from '#chapters/shared.ts'
import {Lost} from '#downloads/screen.ts'
import {indexLibrary, libraryRows, newIn, shelfOf} from '#library/screen.ts'

const DAY = 86_400_000

// A chapter of ten pages, without a name, a cover or a date unless given.
function entryOf(
	series: Series,
	number: number,
	over: {readonly cover?: string; readonly posted?: number; readonly title?: string} = {}
) {
	return ChapterEntry.make({
		cover: Option.fromUndefinedOr(over.cover),
		gone: [],
		number: ChapterNumber.make(number),
		pageCount: 10,
		postedAt: Option.map(Option.fromUndefinedOr(over.posted), day => DateTime.makeUnsafe(day * DAY)),
		series,
		title: over.title ?? ''
	})
}

const library = indexLibrary(Array.map([245, 244, 243, 242], number => entryOf('manga', number)))

function saved(
	opened: readonly {done: boolean; number: number; page: number}[],
	readAt: Readonly<Record<number, number>> = {}
) {
	return placesOf(
		Array.map(opened, point =>
			ProgressPoint.make({
				key: keyOf({number: ChapterNumber.make(point.number), series: 'manga'}),
				readAt: DateTime.makeUnsafe(readAt[point.number] ?? 1),
				reading: Position.make({done: point.done, page: point.page})
			})
		)
	)
}

function newOf(numbers: readonly number[], opened: Parameters<typeof saved>[0]) {
	// Every other chapter has no date, which says nothing of what is new.
	const chapters = indexLibrary(
		Array.map(numbers, number => entryOf('manga', number, number % 2 === 0 ? {posted: number} : {}))
	)
	return pipe(
		libraryRows(chapters.manga, DateTime.makeUnsafe(0), saved(opened)),
		Array.filter(Struct.get('fresh')),
		Array.map(row => row.badge.label)
	)
}

it('marks the unread chapters after the last one finished as new and fills each line to how far in the reader is', () => {
	const rows = libraryRows(
		library.manga,
		DateTime.makeUnsafe(0),
		saved([
			{done: false, number: 244, page: 3},
			{done: true, number: 242, page: 9}
		])
	)
	assert.deepStrictEqual(Array.map(rows, Struct.get('fresh')), [true, false, true, false])
	assert.deepStrictEqual(Array.map(rows, Struct.get('state')), ['new', 'reading', 'new', 'read'])
})

it('keeps a skipped chapter new, dated or not and whole or decimal, until a later one is finished', () => {
	const numbers = [238, 237, 236.5, 236, 235, 234]
	const finished = {done: true, number: 235, page: 9}
	assert.deepStrictEqual(newOf(numbers, [finished, {done: false, number: 237, page: 0}]), ['238', '236.5', '236'])
	assert.deepStrictEqual(newOf(numbers, [finished, {done: true, number: 236.5, page: 9}]), ['238', '237'])
})

it('marks nothing new before a chapter is finished, and every later one after only the first is', () => {
	const archive = Array.reverse(Array.range(1, 160))
	assert.deepStrictEqual(newOf(archive, []), [])
	assert.deepStrictEqual(newOf(archive, [{done: false, number: 40, page: 2}]), [])
	assert.deepStrictEqual(
		newOf(archive, [{done: true, number: 1, page: 9}]),
		Array.map(Array.reverse(Array.range(2, 160)), number => `${number}`)
	)
})

it('keeps every row a mark does not touch, and the whole list while nothing changed', () => {
	const now = DateTime.makeUnsafe(5)
	const before = saved([{done: true, number: 243, page: 9}])
	const rows = libraryRows(library.manga, now, before)
	assert.strictEqual(libraryRows(library.manga, DateTime.makeUnsafe(60_000), before), rows)
	const after = libraryRows(library.manga, now, HashMap.union(before, saved([{done: false, number: 244, page: 1}])))
	assert.deepStrictEqual(
		Array.map(after, (row, index) => row === rows[index]),
		[true, false, true, true]
	)
	const shelves = {manga: rows, webcomic: []}
	const lost = {}
	assert.strictEqual(shelfOf(shelves, 'chapters', '', lost), shelfOf(shelves, 'chapters', ' ', lost))
	assert.strictEqual(shelfOf(shelves, 'manga', '', lost), shelfOf({...shelves, webcomic: [...rows]}, 'manga', '', lost))
	assert.strictEqual(
		shelfOf(shelves, 'webcomic', '', lost),
		shelfOf({...shelves, manga: [...rows]}, 'webcomic', '', lost)
	)
})

// Both series, each chapter out on its own day: the manga weekly, the webcomic in between.
const both = indexLibrary([
	...Array.map([245, 244, 243], (number, index) =>
		entryOf('manga', number, {cover: `cover:${number}`, posted: 30 - index * 7})
	),
	entryOf('webcomic', 160, {posted: 27, title: 'Paper Kites'}),
	entryOf('webcomic', 159, {posted: 20})
])

function shelvesOf(opened: readonly {done: boolean; number: number; page: number; series: Series}[]) {
	const at = DateTime.makeUnsafe(40 * DAY)
	const progress = placesOf(
		Array.map(opened, point =>
			ProgressPoint.make({
				key: keyOf({number: ChapterNumber.make(point.number), series: point.series}),
				readAt: DateTime.makeUnsafe(1),
				reading: Position.make({done: point.done, page: point.page})
			})
		)
	)
	return {manga: libraryRows(both.manga, at, progress), webcomic: libraryRows(both.webcomic, at, progress)}
}

function idsOf(rows: readonly {readonly id: string}[]) {
	return Array.map(rows, Struct.get('id'))
}

function shelfIn(shelves: Parameters<typeof shelfOf>[0], section: Parameters<typeof shelfOf>[1], query = '') {
	return shelfOf(shelves, section, query, {})
}

it('lists both series on the home, newest first by the day each came out, and one series alone in its section', () => {
	const shelves = shelvesOf([])
	assert.deepStrictEqual(idsOf(shelfIn(shelves, 'chapters').rows), [
		'manga:245',
		'webcomic:160',
		'manga:244',
		'webcomic:159',
		'manga:243'
	])
	assert.deepStrictEqual(idsOf(shelfIn(shelves, 'webcomic').rows), ['webcomic:160', 'webcomic:159'])
	assert.strictEqual(shelfIn(shelves, 'webcomic').rows[0]?.spoken, 'Chapter 160, Unread, Paper Kites, Webcomic, 28 Jan')
})

it('pins the chapter to pick up, then lists what is new, then the rest, each chapter once', () => {
	const shelves = shelvesOf([
		{done: false, number: 244, page: 3, series: 'manga'},
		{done: true, number: 243, page: 9, series: 'manga'},
		{done: true, number: 159, page: 9, series: 'webcomic'}
	])
	const shelf = shelfIn(shelves, 'chapters')
	assert.isFalse(shelf.searched)
	assert.deepStrictEqual(idsOf(shelf.rows), ['manga:244', 'manga:245', 'webcomic:160', 'webcomic:159', 'manga:243'])
	// A cover that is gone is left out, and one that failed waits to be asked for again.
	const lost = Record.map({'cover:244': 'gone', 'cover:245': 'waits'} as const, state =>
		Lost.make({chapter: keyOf({number: ChapterNumber.make(244), series: 'manga'}), state, times: 1, told: true})
	)
	const drawn = shelfOf(shelves, 'chapters', '', lost).rows
	assert.deepStrictEqual(Array.map(drawn, Struct.get('cover')), [
		undefined,
		'cover:245',
		undefined,
		undefined,
		'cover:243'
	])
	assert.deepStrictEqual(Array.map(drawn, Struct.get('waits')), [false, true, false, false, false])
	// Each series counts its own new chapters, and none before one of its chapters is finished.
	assert.strictEqual(newIn(shelves.manga), 1)
	assert.strictEqual(newIn(shelvesOf([]).manga), 0)
	// Nothing part read in a series pins nothing: what is new leads.
	const webcomic = shelfIn(shelves, 'webcomic')
	assert.deepStrictEqual(idsOf(webcomic.rows), ['webcomic:160', 'webcomic:159'])
})

it('keeps an undated chapter beside the dated chapter before it in its series, and an archive older than any date last', () => {
	const undated = indexLibrary([
		entryOf('webcomic', 3),
		entryOf('webcomic', 2, {posted: 20}),
		entryOf('webcomic', 1),
		entryOf('manga', 9, {posted: 10})
	])
	const at = DateTime.makeUnsafe(30 * DAY)
	const undatedShelf = shelfIn(
		{manga: libraryRows(undated.manga, at, saved([])), webcomic: libraryRows(undated.webcomic, at, saved([]))},
		'chapters'
	)
	assert.deepStrictEqual(idsOf(undatedShelf.rows), ['webcomic:3', 'webcomic:2', 'manga:9', 'webcomic:1'])
})

it('lists what a search finds across both series, with none leading', () => {
	const shelf = shelfIn(shelvesOf([]), 'manga', 'webcomic')
	assert.deepStrictEqual(idsOf(shelf.rows), ['webcomic:160', 'webcomic:159'])
	assert.isTrue(shelf.searched)
	assert.deepStrictEqual(idsOf(shelfIn(shelvesOf([]), 'chapters', 'kites').rows), ['webcomic:160'])
})

it('finds chapters by number, written alone or as the title', () => {
	const shelves = {manga: libraryRows(library.manga, DateTime.makeUnsafe(2), saved([])), webcomic: []}
	assert.deepStrictEqual(idsOf(shelfIn(shelves, 'manga', ' 244 ').rows), ['manga:244'])
	assert.deepStrictEqual(idsOf(shelfIn(shelves, 'manga', 'chapter 243').rows), ['manga:243'])
	assert.lengthOf(shelfIn(shelves, 'manga', '24').rows, 4)
	assert.isEmpty(shelfIn(shelves, 'manga', 'zoro').rows)
	const numbered = indexLibrary(
		Array.flatMap([246, 124, 24], number => [entryOf('manga', number), entryOf('webcomic', number)])
	)
	const both24 = {
		manga: libraryRows(numbered.manga, DateTime.makeUnsafe(2), HashMap.empty()),
		webcomic: libraryRows(numbered.webcomic, DateTime.makeUnsafe(2), HashMap.empty())
	}
	// The very number asked for comes before those that only hold it, and the open section's leads.
	assert.deepStrictEqual(idsOf(Array.take(shelfIn(both24, 'manga', '24').rows, 2)), ['manga:24', 'webcomic:24'])
	assert.deepStrictEqual(idsOf(Array.take(shelfIn(both24, 'webcomic', '24').rows, 2)), ['webcomic:24', 'manga:24'])
})

// The chapter that leads the list to be picked up.
function numberOf(rows: ReturnType<typeof libraryRows>) {
	return pipe(
		Array.head(shelfIn({manga: rows, webcomic: []}, 'manga').rows),
		Option.filter(row => row.state === 'reading'),
		Option.map(row => row.badge.label)
	)
}

it('picks up the newest chapter part read, and nothing once every opened chapter is finished', () => {
	const at = DateTime.makeUnsafe(4)
	const reading = libraryRows(
		library.manga,
		at,
		saved([
			{done: false, number: 243, page: 2},
			{done: false, number: 242, page: 5}
		])
	)
	assert.deepStrictEqual(numberOf(reading), Option.some('243'))
	const finished = libraryRows(library.manga, at, saved([{done: true, number: 243, page: 9}]))
	assert.deepStrictEqual(numberOf(finished), Option.none())
	assert.deepStrictEqual(numberOf([]), Option.none())
})

it('picks up the chapter read last, and moves on when another is read or its time is corrected', () => {
	const at = DateTime.makeUnsafe(4)
	function pickedUp(readAt: Readonly<Record<number, number>>) {
		const opened = Array.map([244, 243, 242], number => ({done: false, number, page: 2}))
		return numberOf(libraryRows(library.manga, at, saved(opened, readAt)))
	}
	assert.deepStrictEqual(pickedUp({242: 20, 243: 10}), Option.some('242'))
	assert.deepStrictEqual(pickedUp({242: 20, 243: 30}), Option.some('243'))
	assert.deepStrictEqual(pickedUp({242: 20, 243: 15}), Option.some('242'))
})

it('counts a chapter opened at its first page as part read, which makes nothing new', () => {
	const rows = libraryRows(library.manga, DateTime.makeUnsafe(3), saved([{done: false, number: 243, page: 0}]))
	assert.deepStrictEqual(Array.map(rows, Struct.get('fresh')), [false, false, false, false])
	assert.deepStrictEqual(numberOf(rows), Option.some('243'))
	assert.strictEqual(rows[2]?.spoken, 'Chapter 243, Page 1 of 10, Manga')
	assert.strictEqual(rows[2]?.progressRatio, 0.1)
})
