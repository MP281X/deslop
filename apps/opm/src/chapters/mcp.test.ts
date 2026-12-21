import {assert, it} from '@effect/vitest'

import {Array, HashMap, Option, Struct, Tuple} from 'effect'

import {ProgressPoint, ChapterEntry, ChapterNumber, Position, keyOf, ChapterRow} from './contract.ts'
import type {Series} from './contract.ts'
import {chapterRow, latestOf} from './mcp.ts'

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
	entry('manga', 202),
	entry('manga', 201),
	entry('manga', 200),
	entry('webcomic', 151),
	entry('webcomic', 150)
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

function leads(found: typeof positions) {
	return Array.map(latestOf(entries, found), series => [
		series.series,
		Option.map(series.latest, Struct.get('number')),
		series.newer,
		Option.map(series.resume, Struct.get('number'))
	])
}

it('counts as new only the unread chapters after the last one finished, none before one is, manga first', () => {
	assert.deepStrictEqual(leads(positions), [
		['manga', Option.some(ChapterNumber.make(202)), 1, Option.some(ChapterNumber.make(201))],
		['webcomic', Option.some(ChapterNumber.make(151)), 0, Option.none()]
	])
	// Opening 151 before finishing anything makes nothing new, and it is picked up only when it is not already the newest.
	const opened = HashMap.make([
		keyOf({number: ChapterNumber.make(150), series: 'webcomic'}),
		point('webcomic', 150, Position.make({done: false, page: 0}))
	])
	assert.deepStrictEqual(leads(opened), [
		['manga', Option.some(ChapterNumber.make(202)), 0, Option.none()],
		['webcomic', Option.some(ChapterNumber.make(151)), 0, Option.some(ChapterNumber.make(150))]
	])
})

it('gives a chapter its reading state and page count, without its page or cover links', () => {
	assert.deepStrictEqual(
		chapterRow(entry('manga', 201), positions),
		ChapterRow.make({
			number: ChapterNumber.make(201),
			page: 4,
			pages: 20,
			posted: Option.none(),
			reading: 'reading' as const,
			series: 'manga' as const,
			title: 'Chapter 201'
		})
	)
})
