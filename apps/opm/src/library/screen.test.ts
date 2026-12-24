import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashMap, HashSet, Option, Struct, pipe} from 'effect'

import {ProgressPoint, ChapterEntry, ChapterNumber, Position, keyOf} from '#chapters/contract.ts'
import type {Series} from '#chapters/contract.ts'
import {placesOf} from '#chapters/shared.ts'
import {
	gridOf,
	indexLibrary,
	libraryRows,
	matchingChapters,
	newIn,
	resumeOf,
	sectionRows,
	shelfOf
} from '#library/screen.ts'

const DAY = 86_400_000

const library = indexLibrary(
	Array.map([245, 244, 243, 242], number =>
		ChapterEntry.make({
			cover: Option.none<string>(),
			number: ChapterNumber.make(number),
			pageCount: 10,
			postedAt: Option.none<DateTime.Utc>(),
			series: 'manga' as const,
			title: ''
		})
	)
)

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
	const chapters = indexLibrary(
		Array.map(numbers, number =>
			ChapterEntry.make({
				cover: Option.none<string>(),
				number: ChapterNumber.make(number),
				pageCount: 10,
				// Every other chapter has no date, which says nothing of what is new.
				postedAt: number % 2 === 0 ? Option.some(DateTime.makeUnsafe(number * DAY)) : Option.none(),
				series: 'manga' as const,
				title: ''
			})
		)
	)
	return pipe(
		libraryRows(chapters, 'manga', DateTime.makeUnsafe(0), saved(opened)),
		Array.filter(Struct.get('fresh')),
		Array.map(row => row.badge.label)
	)
}

it('marks the unread chapters after the last one finished as new and fills each line to how far in the reader is', () => {
	const rows = libraryRows(
		library,
		'manga',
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
	const rows = libraryRows(library, 'manga', now, before)
	assert.strictEqual(libraryRows(library, 'manga', DateTime.makeUnsafe(60_000), before), rows)
	const after = libraryRows(library, 'manga', now, HashMap.union(before, saved([{done: false, number: 244, page: 1}])))
	assert.deepStrictEqual(
		Array.map(after, (row, index) => row === rows[index]),
		[true, false, true, true]
	)
	const shelves = {manga: rows, webcomic: []}
	assert.strictEqual(shelfOf(shelves, 'chapters', ''), shelfOf(shelves, 'chapters', ' '))
})

// Both series, each chapter out on its own day: the manga weekly, the webcomic in between.
const both = indexLibrary([
	...Array.map([245, 244, 243], (number, index) =>
		ChapterEntry.make({
			cover: Option.some(`cover:${number}`),
			number: ChapterNumber.make(number),
			pageCount: 10,
			postedAt: Option.some(DateTime.makeUnsafe((30 - index * 7) * DAY)),
			series: 'manga' as const,
			title: ''
		})
	),
	...Array.map([160, 159], (number, index) =>
		ChapterEntry.make({
			cover: Option.none<string>(),
			number: ChapterNumber.make(number),
			pageCount: 10,
			postedAt: Option.some(DateTime.makeUnsafe((27 - index * 7) * DAY)),
			series: 'webcomic' as const,
			title: number === 160 ? 'Paper Kites' : ''
		})
	)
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
	return {manga: libraryRows(both, 'manga', at, progress), webcomic: libraryRows(both, 'webcomic', at, progress)}
}

function idsOf(rows: readonly {readonly data: {readonly id: string}}[]) {
	return Array.map(rows, row => row.data.id)
}

it('lists both series on the home, newest first by the day each came out, and one series alone in its section', () => {
	const shelves = shelvesOf([])
	assert.deepStrictEqual(idsOf(sectionRows(shelves, 'chapters')), [
		'manga:245',
		'webcomic:160',
		'manga:244',
		'webcomic:159',
		'manga:243'
	])
	assert.deepStrictEqual(idsOf(sectionRows(shelves, 'webcomic')), ['webcomic:160', 'webcomic:159'])
	assert.strictEqual(sectionRows(shelves, 'webcomic')[0]?.spoken, 'Chapter 160, Unread, Paper Kites, Webcomic, 28 Jan')
})

it('pins the chapter to pick up, then lists what is new, then the rest, each chapter once', () => {
	const shelves = shelvesOf([
		{done: false, number: 244, page: 3, series: 'manga'},
		{done: true, number: 243, page: 9, series: 'manga'},
		{done: true, number: 159, page: 9, series: 'webcomic'}
	])
	const shelf = shelfOf(shelves, 'chapters', '')
	assert.deepStrictEqual(
		Option.map(shelf.pinned, row => row.data.id),
		Option.some('manga:244')
	)
	assert.deepStrictEqual(idsOf(shelf.fresh), ['manga:245', 'webcomic:160'])
	assert.deepStrictEqual(idsOf(shelf.earlier), ['webcomic:159', 'manga:243'])
	assert.deepStrictEqual(shelf.found, Option.none())
	assert.deepStrictEqual(idsOf(gridOf(shelf, HashSet.empty())), [
		'manga:244',
		'manga:245',
		'webcomic:160',
		'webcomic:159',
		'manga:243'
	])
	// A cover that failed is left out, so its chapter's name stands there.
	const drawn = Array.map(gridOf(shelf, HashSet.make('cover:244')), Struct.get('cover'))
	assert.deepStrictEqual(drawn, [undefined, 'cover:245', undefined, undefined, 'cover:243'])
	// Each series counts its own new chapters, and none before one of its chapters is finished.
	assert.strictEqual(newIn(shelves.manga), 1)
	assert.strictEqual(newIn(shelvesOf([]).manga), 0)
	// Nothing part read in a series pins nothing: what is new leads.
	const webcomic = shelfOf(shelves, 'webcomic', '')
	assert.deepStrictEqual(webcomic.pinned, Option.none())
	assert.deepStrictEqual(idsOf(webcomic.fresh), ['webcomic:160'])
	assert.deepStrictEqual(idsOf(webcomic.earlier), ['webcomic:159'])
})

it('keeps an undated chapter beside the dated chapter before it in its series, and an archive older than any date last', () => {
	const undated = indexLibrary([
		...Array.map([3, 2, 1], number =>
			ChapterEntry.make({
				cover: Option.none<string>(),
				number: ChapterNumber.make(number),
				pageCount: 4,
				postedAt: number === 2 ? Option.some(DateTime.makeUnsafe(20 * DAY)) : Option.none<DateTime.Utc>(),
				series: 'webcomic' as const,
				title: ''
			})
		),
		ChapterEntry.make({
			cover: Option.none<string>(),
			number: ChapterNumber.make(9),
			pageCount: 4,
			postedAt: Option.some(DateTime.makeUnsafe(10 * DAY)),
			series: 'manga' as const,
			title: ''
		})
	])
	const at = DateTime.makeUnsafe(30 * DAY)
	const rows = sectionRows(
		{manga: libraryRows(undated, 'manga', at, saved([])), webcomic: libraryRows(undated, 'webcomic', at, saved([]))},
		'chapters'
	)
	assert.deepStrictEqual(idsOf(rows), ['webcomic:3', 'webcomic:2', 'manga:9', 'webcomic:1'])
})

it('lists what a search finds across both series in place of the pinned row and the groups', () => {
	const shelf = shelfOf(shelvesOf([]), 'manga', 'webcomic')
	assert.deepStrictEqual(Option.map(shelf.found, idsOf), Option.some(['webcomic:160', 'webcomic:159']))
	assert.deepStrictEqual(shelf.pinned, Option.none())
	assert.deepStrictEqual(
		Option.map(shelfOf(shelvesOf([]), 'chapters', 'kites').found, idsOf),
		Option.some(['webcomic:160'])
	)
})

it('finds chapters by number, written alone or as the title, and lists every chapter for an empty search', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(2), saved([]))
	assert.deepStrictEqual(
		Array.map(matchingChapters(rows, ' 244 '), row => row.badge.label),
		['244']
	)
	assert.deepStrictEqual(
		Array.map(matchingChapters(rows, 'chapter 243'), row => row.badge.label),
		['243']
	)
	assert.deepStrictEqual(
		Array.map(matchingChapters(rows, '24'), row => row.badge.label),
		['245', '244', '243', '242']
	)
	assert.strictEqual(matchingChapters(rows, ''), rows)
	const numbered = indexLibrary(
		Array.flatMap([246, 124, 24], number =>
			Array.map(['manga', 'webcomic'] as const, series =>
				ChapterEntry.make({
					cover: Option.none<string>(),
					number: ChapterNumber.make(number),
					pageCount: 10,
					postedAt: Option.none<DateTime.Utc>(),
					series,
					title: ''
				})
			)
		)
	)
	const shelves = {
		manga: libraryRows(numbered, 'manga', DateTime.makeUnsafe(2), HashMap.empty()),
		webcomic: libraryRows(numbered, 'webcomic', DateTime.makeUnsafe(2), HashMap.empty())
	}
	// The very number asked for comes before those that only hold it.
	assert.deepStrictEqual(
		Array.map(matchingChapters(shelves.manga, '24'), row => row.badge.label),
		['24', '246', '124']
	)
	// Of the two series' chapters with that number, the open section's leads.
	for (const section of ['manga', 'webcomic'] as const) {
		assert.strictEqual(Option.getOrThrow(shelfOf(shelves, section, '24').found)[0]?.series, section)
	}
	assert.deepStrictEqual(matchingChapters(rows, 'zoro'), [])
})

function numberOf(rows: ReturnType<typeof libraryRows>) {
	return Option.map(resumeOf(rows), row => row.badge.label)
}

it('picks up the newest chapter part read, and nothing once every opened chapter is finished', () => {
	const at = DateTime.makeUnsafe(4)
	const reading = libraryRows(
		library,
		'manga',
		at,
		saved([
			{done: false, number: 243, page: 2},
			{done: false, number: 242, page: 5}
		])
	)
	assert.deepStrictEqual(numberOf(reading), Option.some('243'))
	const finished = libraryRows(library, 'manga', at, saved([{done: true, number: 243, page: 9}]))
	assert.deepStrictEqual(numberOf(finished), Option.none())
	assert.deepStrictEqual(numberOf([]), Option.none())
})

it('picks up the chapter read last, and moves on when another is read or its time is corrected', () => {
	const at = DateTime.makeUnsafe(4)
	function pickedUp(readAt: Readonly<Record<number, number>>) {
		const opened = Array.map([244, 243, 242], number => ({done: false, number, page: 2}))
		return numberOf(libraryRows(library, 'manga', at, saved(opened, readAt)))
	}
	assert.deepStrictEqual(pickedUp({242: 20, 243: 10}), Option.some('242'))
	assert.deepStrictEqual(pickedUp({242: 20, 243: 30}), Option.some('243'))
	assert.deepStrictEqual(pickedUp({242: 20, 243: 15}), Option.some('242'))
})

it('counts a chapter opened at its first page as part read, which makes nothing new', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(3), saved([{done: false, number: 243, page: 0}]))
	assert.deepStrictEqual(Array.map(rows, Struct.get('fresh')), [false, false, false, false])
	assert.deepStrictEqual(numberOf(rows), Option.some('243'))
	assert.strictEqual(rows[2]?.spoken, 'Chapter 243, Page 1 of 10, Manga')
	assert.strictEqual(rows[2]?.progressRatio, 0.1)
})
