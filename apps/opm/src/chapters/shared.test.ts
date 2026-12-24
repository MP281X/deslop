import {assert, it} from '@effect/vitest'

import {Struct, Array, DateTime, Effect, Fiber, HashSet, Option, Ref, Schema, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {
	ChapterEntry,
	ProgressPoint,
	ChapterIdentity,
	ReadingChapter,
	ChapterNumber,
	Manifest,
	Position,
	keyOf
} from './contract.ts'
import {
	Catalogue,
	SavedChapters,
	placesOf,
	savedManifest,
	savedPage,
	turnPage,
	turnsOf,
	withoutCovers
} from './shared.ts'
import type {ReaderState} from './shared.ts'

import {pageImage} from '#downloads/screen.ts'
import {indexLibrary, libraryRows} from '#library/screen.ts'

function item(number: number, pages: number) {
	return ReadingChapter.make({
		number: ChapterNumber.make(number),
		pages: Array.makeBy(pages, page => `https://example.com/${number}/a/${page}.png`),
		series: 'manga' as const
	}) satisfies ReadingChapter
}

const OPENED: ReaderState = {inView: Option.none(), strip: []}

it.effect(
	'fails and releases a stalled image after 90 seconds, then accepts a fresh load',
	Effect.fnUntraced(function* () {
		const released = yield* Ref.make(false)
		const reading = yield* Stream.never.pipe(Stream.ensuring(Ref.set(released, true)), pageImage, Effect.forkChild)
		yield* TestClock.adjust('89 seconds')
		assert.isUndefined(reading.pollUnsafe())
		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* Fiber.join(reading), 0)
		assert.isTrue(yield* Ref.get(released))
		assert.strictEqual(yield* pageImage(Stream.make(0.6)), 0.6)
	})
)

it.effect(
	'round trips the chapter manifest and position through disk JSON',
	Effect.fnUntraced(function* () {
		const identity = ChapterIdentity.make({number: ChapterNumber.make(240), series: 'manga'})
		const key = keyOf(identity)
		const copy = SavedChapters.make({
			catalogue: Option.some(Catalogue.make({entries: [], revision: 'one'})),
			manifests: [
				Manifest.cases.Selected.make({
					chapter: ReadingChapter.make(Struct.assign(identity, {pages: ['first', 'second'] as const})),
					key,
					revision: Option.none()
				})
			],
			progress: Option.some([
				ProgressPoint.make({key, readAt: DateTime.makeUnsafe(1), reading: Position.make({done: true, page: 1})})
			])
		})
		// A chapter that was missing is asked about again.
		const missing = SavedChapters.make(Struct.assign(copy, {manifests: [Manifest.cases.Missing.make({key})]}))
		assert.deepStrictEqual(savedManifest(missing, key), Option.none())
		assert.deepStrictEqual(savedManifest(copy, key), Array.head(copy.manifests))
		const Json = Schema.fromJsonString(SavedChapters)
		assert.deepStrictEqual(yield* Effect.flatMap(Schema.encodeEffect(Json)(copy), Schema.decodeEffect(Json)), copy)
	})
)

it('saves the first page of an interior spread and the last page of a chapter-ending spread', () => {
	const following = [item(240, 5), item(241, 3)]
	const opened = ChapterNumber.make(240)
	const middle = Option.getOrThrow(turnPage({...OPENED, strip: following}, {opened, pages: [1, 2]}))
	assert.strictEqual(middle.index, 1)
	assert.deepStrictEqual(middle.turns, [{chapter: following[0], finish: false, page: 1}])

	const end = Option.getOrThrow(turnPage(middle.next, {opened, pages: [3, 4]}))
	assert.strictEqual(end.index, 4)
	assert.deepStrictEqual(end.turns, [{chapter: following[0], finish: false, page: 4}])
	assert.deepStrictEqual(end.next.strip, following)

	const crossed = Option.getOrThrow(turnPage(end.next, {opened, pages: [5]}))
	assert.deepStrictEqual(crossed.turns, [
		{chapter: following[0], finish: true, page: 4},
		{chapter: following[1], finish: false, page: 0}
	])
})

function placeAt(chapter: ReadingChapter, page: number) {
	const reading = Position.make({done: false, page})
	return placesOf([ProgressPoint.make({key: keyOf(chapter), readAt: DateTime.makeUnsafe(1), reading})])
}

function rowFor(chapter: ReadingChapter, page: number) {
	return Array.head(
		libraryRows(
			indexLibrary([
				ChapterEntry.make(
					Struct.assign(chapter, {
						cover: Option.none(),
						pageCount: chapter.pages.length,
						postedAt: Option.none(),
						title: ''
					})
				)
			]),
			chapter.series,
			DateTime.makeUnsafe(0),
			placeAt(chapter, page)
		)
	)
}

it('shows and opens the last page when a revision removes the saved page', () => {
	const revised = item(240, 20)
	assert.strictEqual(savedPage(revised, placeAt(revised, 24)), 19)
	const revisedRow = Option.getOrThrow(rowFor(revised, 24))
	assert.include(revisedRow.spoken, 'Page 20 of 20')

	const single = item(240, 1)
	assert.strictEqual(savedPage(single, placeAt(single, 24)), 0)
	const singleRow = Option.getOrThrow(rowFor(single, 24))
	assert.include(singleRow.spoken, 'Page 1 of 1')
})

it('pairs only portrait interior pages within each chapter and finds the same page when it folds', () => {
	const first = item(240, 6)
	const second = item(241, 3)
	const wide = HashSet.make('https://example.com/240/a/4.png')
	const chapters = [first, second]
	const spread = turnsOf(chapters, {spread: true}, wide)
	assert.deepStrictEqual(spread, [[0], [1, 2], [3], [4], [5], [6], [7, 8]])
	assert.deepStrictEqual(Option.getOrThrow(Array.findFirst(spread, pair => Array.contains(pair, 2))), [1, 2])
	assert.deepStrictEqual(
		Option.getOrThrow(Array.findFirst(turnsOf(chapters, {spread: false}, wide), pair => Array.contains(pair, 2))),
		[2]
	)
})

it('keeps every chapter of a copy too large to save, and asks for its covers again', () => {
	const entry = ChapterEntry.make({
		cover: Option.some('https://example.com/cover.png'),
		number: ChapterNumber.make(240),
		pageCount: 4,
		postedAt: Option.none(),
		series: 'manga',
		title: 'Kept'
	})
	const catalogue = pipe(
		SavedChapters.make({
			catalogue: Option.some(Catalogue.make({entries: [entry], revision: 'server'})),
			manifests: [],
			progress: Option.none()
		}),
		withoutCovers,
		Struct.get('catalogue'),
		Option.getOrThrow
	)
	assert.deepStrictEqual(catalogue.entries, [ChapterEntry.make(Struct.assign(entry, {cover: Option.none<string>()}))])
	assert.notStrictEqual(catalogue.revision, 'server')
})
