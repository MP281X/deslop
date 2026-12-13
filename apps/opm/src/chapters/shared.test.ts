import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Fiber, HashMap, HashSet, Option, Ref, Schema, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {ChapterNumber, Manifest, keyOf} from './contract.ts'
import type {ReadingChapter} from './contract.ts'
import {
	SavedChapters,
	amendPlace,
	openedPlace,
	pendingPlaces,
	progressWith,
	savedPage,
	turnPage,
	turnsOf
} from './shared.ts'
import type {ReaderState} from './shared.ts'

import {pageImage} from '#downloads/screen.ts'
import {indexLibrary, libraryRows} from '#library/screen.ts'

function item(number: number, pages: number) {
	return {
		base: {epoch: 'server', version: 0},
		number: ChapterNumber.make(number),
		pages: Array.makeBy(pages, page => `https://example.com/${number}/a/${page}.png`),
		reading: Option.none(),
		series: 'manga' as const
	} satisfies ReadingChapter
}

const OPENED: ReaderState = {finished: HashSet.empty(), inView: Option.none(), strip: []}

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
		const identity = {number: ChapterNumber.make(240), series: 'manga'} as const
		const key = keyOf(identity)
		const copy = SavedChapters.make({
			catalogue: Option.some([]),
			manifests: [
				Manifest.cases.Selected.make({
					chapter: {
						...identity,
						base: {epoch: 'server', version: 0},
						pages: ['first', 'second'],
						reading: Option.none()
					},
					key,
					revision: Option.none()
				})
			],
			progress: Option.some({
				epoch: 'server',
				positions: HashMap.make([key, {position: {...identity, done: true, page: 1}, version: 1}]),
				version: 1
			})
		})
		const Json = Schema.fromJsonString(SavedChapters)
		assert.deepStrictEqual(yield* Effect.flatMap(Schema.encodeEffect(Json)(copy), Schema.decodeEffect(Json)), copy)
	})
)

it('saves the first page of an interior spread and the last page of a chapter-ending spread', () => {
	const following = [item(240, 5), item(241, 3)]
	const opened = ChapterNumber.make(240)
	const middle = Option.getOrThrow(turnPage({...OPENED, strip: following}, {opened, pages: [1, 2]}))
	assert.strictEqual(middle.index, 1)
	assert.deepStrictEqual(middle.saves, [
		{
			base: {epoch: 'server', version: 0},
			mark: Option.none(),
			position: {done: false, number: opened, page: 1, series: 'manga'}
		}
	])

	const end = Option.getOrThrow(turnPage(middle.next, {opened, pages: [3, 4]}))
	assert.strictEqual(end.index, 4)
	assert.deepStrictEqual(end.saves, [
		{
			base: {epoch: 'server', version: 0},
			mark: Option.none(),
			position: {done: true, number: opened, page: 4, series: 'manga'}
		}
	])
	assert.deepStrictEqual(end.next.strip, following)
})

function rowFor(chapter: ReadingChapter, page: number) {
	return Array.head(
		libraryRows(
			indexLibrary([
				{...chapter, cover: Option.none(), pageCount: chapter.pages.length, postedAt: Option.none(), title: ''}
			]),
			chapter.series,
			DateTime.makeUnsafe(0),
			{
				canMark: false,
				places: HashMap.empty(),
				positions: HashMap.make([
					keyOf(chapter),
					{position: {done: false, number: chapter.number, page, series: chapter.series}, version: 0}
				])
			}
		)
	)
}

it('shows and opens the last page when a revision removes the saved page', () => {
	const reading = Option.some({done: false, page: 24})
	const revised = {...item(240, 20), reading}
	assert.strictEqual(savedPage(revised), 19)
	const revisedRow = Option.getOrThrow(rowFor(revised, 24))
	assert.deepStrictEqual(revisedRow.progress, {line: 'p. 20 of 20', ratio: 1, text: '20/20'})

	const single = {...item(240, 1), reading}
	assert.strictEqual(savedPage(single), 0)
	const singleRow = Option.getOrThrow(rowFor(single, 24))
	assert.deepStrictEqual(singleRow.progress, {line: 'p. 1 of 1', ratio: 1, text: '1/1'})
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

it('keeps unsaved intent until a newer commit to the same chapter, including after a lost acknowledgement', () => {
	const saved = {done: false, number: ChapterNumber.make(253), page: 0, series: 'manga'} as const
	const key = keyOf(saved)
	const base = {epoch: 'server', version: 0}
	const next = {...saved, page: 1}
	const first = progressWith(
		{epoch: '', positions: HashMap.empty(), version: 0},
		{...base, reset: true, upserted: [{position: saved, version: 0}]}
	)
	const places = HashMap.make([
		key,
		{
			base,
			mark: Option.none(),
			position: next,
			problem: Option.none(),
			readerVisit: 0,
			saving: false,
			sequence: 2,
			stale: Option.none()
		}
	])
	assert.strictEqual(amendPlace(places, key, 1, 'Superseded', {stale: false}), places)
	assert.strictEqual(
		HashMap.size(pendingPlaces(amendPlace(places, key, 2, 'Write refused', {stale: false}), Option.some(first))),
		1
	)
	const changed = progressWith(first, {
		epoch: 'server',
		reset: false,
		upserted: [{position: {...saved, number: ChapterNumber.make(254)}, version: 1}],
		version: 1
	})
	assert.strictEqual(HashMap.size(pendingPlaces(places, Option.some(changed))), 1)
	const current = progressWith(first, {
		epoch: 'server',
		reset: true,
		upserted: [{position: {...saved, page: 2}, version: 2}],
		version: 2
	})
	assert.isTrue(HashMap.isEmpty(pendingPlaces(places, Option.some(current))))
})

it('reports a rejected turn without using it as saved progress', () => {
	const chapter = item(240, 8)
	const key = keyOf(chapter)
	const position = {done: false, number: chapter.number, page: 2, series: chapter.series}
	const progress = {epoch: 'server', positions: HashMap.make([key, {position, version: 1}]), version: 1}

	const rejected = pendingPlaces(
		amendPlace(
			HashMap.make([
				key,
				{
					base: chapter.base,
					mark: Option.none(),
					position: {...position, page: 1},
					problem: Option.none(),
					readerVisit: 0,
					saving: false,
					sequence: 2,
					stale: Option.none()
				}
			]),
			key,
			2,
			'The saved position changed.',
			{stale: true}
		),
		Option.some(progress)
	)
	assert.deepStrictEqual(
		Option.getOrThrow(HashMap.get(rejected, key)).problem,
		Option.some('The saved position changed.')
	)
	assert.strictEqual(savedPage(openedPlace(chapter, rejected, Option.some(progress))), 2)
})

it('rolls back a rejected optimistic mark without using it to open the reader', () => {
	const chapter = item(240, 8)
	const key = keyOf(chapter)
	const position = {done: true, number: chapter.number, page: 7, series: chapter.series}
	const base = {epoch: 'server', version: 1}
	const progress = {...base, positions: HashMap.make([key, {position, version: base.version}])}
	const places = HashMap.make([
		key,
		{
			base,
			mark: Option.some<true>(true),
			position: {...position, done: false, page: 0},
			problem: Option.none(),
			readerVisit: 0,
			saving: false,
			sequence: 2,
			stale: Option.none()
		}
	])
	assert.strictEqual(savedPage(openedPlace(chapter, places, Option.some(progress))), 7)
	assert.strictEqual(amendPlace(places, key, 1, 'Superseded', {stale: false}), places)
	const failed = amendPlace(places, key, 2, 'Refused', {stale: false})
	assert.strictEqual(savedPage(openedPlace(chapter, failed, Option.some(progress))), 7)
	assert.isTrue(
		pipe(
			failed,
			HashMap.get(key),
			Option.exists(place => Option.contains(place.problem, 'Refused') && Option.contains(place.stale, true))
		)
	)
})
