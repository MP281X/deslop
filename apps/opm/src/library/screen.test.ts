import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashMap, Option} from 'effect'

import {ChapterNumber, keyOf} from '#chapters/contract.ts'
import {finishedMarks, indexLibrary, libraryRows, placeOf, shelfOrder} from '#library/screen.ts'

const library = indexLibrary(
	Array.map([245, 244, 243, 242], number => ({
		cover: Option.none<string>(),
		number: ChapterNumber.make(number),
		pageCount: 10,
		postedAt: Option.none<DateTime.Utc>(),
		series: 'manga' as const,
		title: ''
	}))
)

function saved(opened: readonly {done: boolean; number: number; page: number}[]) {
	return {
		canMark: false,
		places: HashMap.empty(),
		positions: HashMap.fromIterable(
			Array.map(opened, point => {
				const position = {...point, number: ChapterNumber.make(point.number), series: 'manga' as const}
				return [keyOf(position), {position, version: 0}] as const
			})
		)
	}
}

it('marks the chapters newer than the newest opened and fills each line to how far in the reader is', () => {
	const rows = libraryRows(
		library,
		'manga',
		DateTime.makeUnsafe(0),
		saved([
			{done: false, number: 244, page: 3},
			{done: true, number: 243, page: 9}
		])
	)
	assert.deepStrictEqual(
		Array.map(rows, row => row.fresh),
		[true, false, false, false]
	)
	assert.deepStrictEqual(
		Array.map(rows, row => row.ratio),
		[0, 0.4, 1, 0]
	)
})

it('marks no chapter new before any is opened', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(1), saved([]))
	assert.deepStrictEqual(
		Array.map(rows, row => row.fresh),
		[false, false, false, false]
	)
})

it('puts the ring on the chapter named, else the newest opened, empty when none was', () => {
	const state = saved([{done: false, number: 244, page: 3}])
	assert.deepStrictEqual(Option.getOrThrow(placeOf(library, 'manga', state, Option.none())), {count: 10, page: 4})
	assert.strictEqual(Option.getOrThrow(placeOf(library, 'manga', state, Option.some(ChapterNumber.make(245)))).page, 0)
	assert.isTrue(Option.isNone(placeOf(library, 'manga', saved([]), Option.none())))
})

it('lists the series with a new chapter first and leaves out a series with none', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(2), saved([{done: false, number: 244, page: 3}]))
	assert.deepStrictEqual(shelfOrder({manga: rows, webcomic: []}), ['manga'])
	assert.deepStrictEqual(shelfOrder({manga: Array.map(rows, row => ({...row, fresh: false})), webcomic: rows}), [
		'webcomic',
		'manga'
	])
})

function progressOf(position: Parameters<typeof keyOf>[0] & {done: boolean; page: number}) {
	return Option.some({epoch: 'e', positions: HashMap.make([keyOf(position), {position, version: 1}]), version: 1})
}

it('counts each Read mark once it stops waiting, landed only when the saved place agrees', () => {
	const position = {done: true, number: ChapterNumber.make(245), page: 9, series: 'manga' as const}
	const waiting = HashMap.make([
		keyOf(position),
		{
			base: {epoch: 'e', version: 0},
			mark: Option.some(true as const),
			position,
			problem: Option.none(),
			readerVisit: 0,
			sequence: 1,
			stale: Option.none()
		}
	])
	assert.deepStrictEqual(finishedMarks(waiting, waiting, progressOf(position)), [])
	assert.deepStrictEqual(finishedMarks(waiting, HashMap.empty(), progressOf(position)), [true])
	assert.deepStrictEqual(finishedMarks(waiting, HashMap.empty(), progressOf({...position, done: false})), [false])
})
