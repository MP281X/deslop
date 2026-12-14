import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashMap, Option, Struct, Tuple} from 'effect'

import {
	ProgressVersion,
	ChapterIdentity,
	ProgressPoint,
	ChapterEntry,
	ChapterNumber,
	Position,
	ReadingIntent,
	keyOf
} from '#chapters/contract.ts'
import {Place, Progress, PlaceState} from '#chapters/shared.ts'
import {finishedMarks, indexLibrary, libraryRows, shelfOrder} from '#library/screen.ts'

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

function saved(opened: readonly {done: boolean; number: number; page: number}[]) {
	return {
		canMark: false,
		places: HashMap.empty(),
		positions: HashMap.fromIterable(
			Array.map(opened, point => {
				const key = keyOf({number: ChapterNumber.make(point.number), series: 'manga'})
				return Tuple.make(
					key,
					ProgressPoint.make({
						key,
						reading: Option.some(Position.make({done: point.done, page: point.page})),
						version: 0
					})
				)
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
	assert.deepStrictEqual(Array.map(rows, Struct.get('fresh')), [true, false, false, false])
	assert.deepStrictEqual(Array.map(rows, Struct.get('ratio')), [0, 0.4, 1, 0])
})

it('marks no chapter new before any is opened', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(1), saved([]))
	assert.deepStrictEqual(Array.map(rows, Struct.get('fresh')), [false, false, false, false])
})

it('lists the series with a new chapter first and leaves out a series with none', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(2), saved([{done: false, number: 244, page: 3}]))
	assert.deepStrictEqual(shelfOrder({manga: rows, webcomic: []}), ['manga'])
	assert.deepStrictEqual(shelfOrder({manga: Array.map(rows, row => ({...row, fresh: false})), webcomic: rows}), [
		'webcomic',
		'manga'
	])
})

it('counts a chapter opened at its first page as opened, so older releases are not new', () => {
	const rows = libraryRows(library, 'manga', DateTime.makeUnsafe(3), saved([{done: false, number: 243, page: 0}]))
	assert.deepStrictEqual(Array.map(rows, Struct.get('fresh')), [true, true, false, false])
})

const marked = ChapterIdentity.make({number: ChapterNumber.make(245), series: 'manga' as const})
const markedKey = keyOf(marked)

function progressOf(reading: Option.Option<Position>) {
	return Option.some(
		Progress.make({
			epoch: 'e',
			positions: HashMap.make([markedKey, ProgressPoint.make({key: markedKey, reading, version: 1})]),
			version: 1
		})
	)
}

function markPlace(state: PlaceState) {
	return Place.make({
		base: ProgressVersion.make({epoch: 'e', version: 0}),
		intent: ReadingIntent.cases.Mark.make({chapter: marked, read: true}),
		pages: 10,
		readerVisit: 0,
		sequence: 1,
		state
	})
}

it('counts each Read mark once it stops waiting, landed only when acknowledged or agreed', () => {
	const waiting = HashMap.make([markedKey, markPlace(PlaceState.cases.Saving.make({}))])
	const read = progressOf(Option.some(Position.make({done: true, page: 9})))
	assert.deepStrictEqual(finishedMarks(waiting, waiting, read), [])
	assert.deepStrictEqual(finishedMarks(waiting, HashMap.empty(), read), [true])
	assert.deepStrictEqual(finishedMarks(waiting, HashMap.empty(), progressOf(Option.none())), [false])
	const failed = HashMap.make([markedKey, markPlace(PlaceState.cases.Failed.make({problem: 'Offline'}))])
	assert.deepStrictEqual(finishedMarks(waiting, failed, read), [false])
	const acknowledged = HashMap.make([
		markedKey,
		markPlace(PlaceState.cases.Saved.make({at: ProgressVersion.make({epoch: 'e', version: 2})}))
	])
	assert.deepStrictEqual(finishedMarks(waiting, acknowledged, progressOf(Option.none())), [true])
})
