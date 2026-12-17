import {assert, it} from '@effect/vitest'

import {Array, HashMap, Option, Struct, Tuple, pipe} from 'effect'

import {ProgressPoint, ChapterEntry, ChapterNumber, Position, keyOf, ChapterRow} from './contract.ts'
import type {Series} from './contract.ts'
import {chapterRows, latestOf} from './mcp.ts'

function entry(series: Series, number: number) {
	return ChapterEntry.make({
		cover: Option.some(`https://images.example.test/${series}/${number}.jpg`),
		number: ChapterNumber.make(number),
		pageCount: 20,
		postedAt: Option.none(),
		series,
		title: `Chapter ${number}`
	}) satisfies ChapterEntry
}

function point(series: Series, number: number, at: Position) {
	return ProgressPoint.make({
		key: keyOf({number: ChapterNumber.make(number), series}),
		reading: Option.some(at),
		version: 1
	}) satisfies ProgressPoint
}

const entries = [
	entry('manga', 200),
	entry('manga', 201),
	entry('manga', 202),
	entry('webcomic', 150),
	entry('webcomic', 151)
]
const positions = HashMap.fromIterable(
	Array.map(
		[
			point('manga', 200, Position.make({done: true, page: 19})),
			point('manga', 201, Position.make({done: false, page: 4}))
		],
		found => Tuple.make(found.key, found)
	)
)

it('counts as new only the unread chapters after the newest one opened, none before one is, manga first', () => {
	const rows = chapterRows(entries, positions)
	assert.deepStrictEqual(
		Array.map(latestOf(rows), series => Option.map(series.resume, Struct.get('number'))),
		[Option.some(ChapterNumber.make(201)), Option.none()]
	)
	assert.deepStrictEqual(
		Array.map(latestOf(rows), series => [series.series, Option.map(series.latest, Struct.get('number')), series.newer]),
		[
			['manga', Option.some(ChapterNumber.make(202)), 1],
			['webcomic', Option.some(ChapterNumber.make(151)), 0]
		]
	)
	assert.deepStrictEqual(
		Array.map(rows, row => `${row.series}:${row.number}:${row.reading}`),
		['manga:202:unread', 'manga:201:reading', 'manga:200:read', 'webcomic:151:unread', 'webcomic:150:unread']
	)
})

it('gives a chapter its reading state and page count, without its page or cover links', () => {
	assert.deepStrictEqual(
		Array.head(chapterRows(entries, positions)),
		Option.some(
			ChapterRow.make({
				number: ChapterNumber.make(202),
				page: 0,
				pages: 20,
				posted: Option.none(),
				reading: 'unread' as const,
				series: 'manga' as const,
				title: 'Chapter 202'
			})
		)
	)
})

it('treats a chapter opened at its first page as reading, as the shelf does', () => {
	const opened = HashMap.make([
		keyOf({number: ChapterNumber.make(150), series: 'webcomic'}),
		point('webcomic', 150, Position.make({done: false, page: 0}))
	])
	const rows = chapterRows(entries, opened)
	assert.deepStrictEqual(
		pipe(
			rows,
			Array.filter(row => row.series === 'webcomic'),
			Array.map(Struct.get('reading'))
		),
		['unread', 'reading']
	)
	assert.deepStrictEqual(Array.map(latestOf(rows), Struct.get('newer')), [0, 1])
})
