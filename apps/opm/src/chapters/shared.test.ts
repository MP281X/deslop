import {assert, it} from '@effect/vitest'

import {
	Struct,
	Array,
	DateTime,
	Effect,
	Fiber,
	HashMap,
	HashSet,
	Option,
	Ref,
	Result,
	Schema,
	Stream,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {
	ChapterEntry,
	ReadingSave,
	ProgressPoint,
	ChapterIdentity,
	ProgressVersion,
	ReadingChapter,
	ChapterNumber,
	Manifest,
	Position,
	ReadingIntent,
	keyOf
} from './contract.ts'
import {
	Catalogue,
	Place,
	Progress,
	PlaceState,
	SavedChapters,
	isPending,
	openedPlace,
	pendingPlaces,
	problemOf,
	savedManifest,
	savedPage,
	settlePlace,
	shownReading,
	turnPage,
	turnsOf,
	withoutCovers
} from './shared.ts'
import type {ReaderState} from './shared.ts'

import {pageImage} from '#downloads/screen.ts'
import {indexLibrary, libraryRows} from '#library/screen.ts'

function item(number: number, pages: number) {
	return ReadingChapter.make({
		base: ProgressVersion.make({epoch: 'server', version: 0}),
		number: ChapterNumber.make(number),
		pages: Array.makeBy(pages, page => `https://example.com/${number}/a/${page}.png`),
		reading: Option.none(),
		series: 'manga' as const
	}) satisfies ReadingChapter
}

const CHAPTER_240 = ChapterIdentity.make({number: ChapterNumber.make(240), series: 'manga'})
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
					chapter: ReadingChapter.make(
						Struct.assign(identity, {
							base: ProgressVersion.make({epoch: 'server', version: 0}),
							pages: ['first', 'second'] as const,
							reading: Option.none()
						})
					),
					key,
					revision: Option.none()
				})
			],
			progress: Option.some(
				Progress.make({
					epoch: 'server',
					positions: HashMap.make([
						key,
						ProgressPoint.make({key, reading: Option.some(Position.make({done: true, page: 1})), version: 1})
					]),
					version: 1
				})
			)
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
		ReadingSave.make({
			base: ProgressVersion.make({epoch: 'server', version: 0}),
			intent: ReadingIntent.cases.Turn.make({chapter: CHAPTER_240, page: 1})
		})
	])

	const end = Option.getOrThrow(turnPage(middle.next, {opened, pages: [3, 4]}))
	assert.strictEqual(end.index, 4)
	assert.deepStrictEqual(end.saves, [
		ReadingSave.make({
			base: ProgressVersion.make({epoch: 'server', version: 0}),
			intent: ReadingIntent.cases.Turn.make({chapter: CHAPTER_240, page: 4})
		})
	])
	assert.deepStrictEqual(end.next.strip, following)

	const crossed = Option.getOrThrow(turnPage(end.next, {opened, pages: [5]}))
	assert.deepStrictEqual(Array.map(crossed.saves, Struct.get('intent')), [
		ReadingIntent.cases.Finish.make({chapter: CHAPTER_240}),
		ReadingIntent.cases.Turn.make({
			chapter: ChapterIdentity.make({number: ChapterNumber.make(241), series: 'manga'}),
			page: 0
		})
	])
})

function turnTo(page: number) {
	return ReadingIntent.cases.Turn.make({chapter: CHAPTER_240, page})
}

it('derives the committed place from the intent: a turn keeps a finished chapter finished, Unread forgets it', () => {
	const done = Option.some(Position.make({done: true, page: 9}))
	assert.deepStrictEqual(
		Position.commit(turnTo(3), 10, Option.none()),
		Result.succeed(Option.some(Position.make({done: false, page: 3})))
	)
	assert.deepStrictEqual(
		Position.commit(turnTo(9), 10, Option.none()),
		Result.succeed(Option.some(Position.make({done: true, page: 9})))
	)
	assert.deepStrictEqual(
		Position.commit(turnTo(3), 10, done),
		Result.succeed(Option.some(Position.make({done: true, page: 3})))
	)
	assert.isTrue(Result.isFailure(Position.commit(turnTo(10), 10, Option.none())))
	const finish = ReadingIntent.cases.Finish.make({chapter: CHAPTER_240})
	assert.deepStrictEqual(Position.commit(finish, 10, Option.none()), Result.succeed(done))
	const unread = ReadingIntent.cases.Mark.make({chapter: CHAPTER_240, read: false})
	assert.deepStrictEqual(Position.commit(unread, 10, done), Result.succeed(Option.none()))
	assert.strictEqual(Position.reading(Option.some(Position.make({done: false, page: 0}))), 'reading')
})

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
			{
				places: HashMap.empty(),
				positions: HashMap.make([
					keyOf(chapter),
					ProgressPoint.make({
						key: keyOf(chapter),
						reading: Option.some(Position.make({done: false, page})),
						version: 0
					})
				])
			}
		)
	)
}

it('shows and opens the last page when a revision removes the saved page', () => {
	const reading = Option.some(Position.make({done: false, page: 24}))
	const revised = ReadingChapter.make(Struct.assign(item(240, 20), {reading}))
	assert.strictEqual(savedPage(revised), 19)
	const revisedRow = Option.getOrThrow(rowFor(revised, 24))
	assert.deepStrictEqual(revisedRow.progress, {line: 'Page 20 of 20', page: 20})

	const single = ReadingChapter.make(Struct.assign(item(240, 1), {reading}))
	assert.strictEqual(savedPage(single), 0)
	const singleRow = Option.getOrThrow(rowFor(single, 24))
	assert.deepStrictEqual(singleRow.progress, {line: 'Page 1 of 1', page: 1})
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

function place(chapter: ReadingChapter, intent: ReadingIntent, state: PlaceState, base = chapter.base) {
	return Place.make({base, intent, pages: chapter.pages.length, readerVisit: 0, sequence: 2, state})
}

function progressAt(chapter: ReadingChapter, reading: Option.Option<Position>, version: number) {
	const key = keyOf(chapter)
	return Progress.make({
		epoch: 'server',
		positions: HashMap.make([key, ProgressPoint.make({key, reading, version})]),
		version
	})
}

it('keeps an acknowledged turn until the stream reaches its commit, and a failed one until the saved place agrees', () => {
	const chapter = item(253, 8)
	const key = keyOf(chapter)
	const saved = HashMap.make([
		key,
		place(
			chapter,
			ReadingIntent.cases.Turn.make({chapter: keyOf(chapter), page: 1}),
			PlaceState.cases.Saved.make({at: ProgressVersion.make({epoch: 'server', version: 3})})
		)
	])
	assert.strictEqual(HashMap.size(pendingPlaces(saved, Option.some(progressAt(chapter, Option.none(), 2)))), 1)
	assert.isTrue(HashMap.isEmpty(pendingPlaces(saved, Option.some(progressAt(chapter, Option.none(), 3)))))
	assert.strictEqual(settlePlace(saved, key, 1, PlaceState.cases.Failed.make({problem: 'Superseded'})), saved)

	const failed = settlePlace(saved, key, 2, PlaceState.cases.Failed.make({problem: 'Write refused'}))
	assert.strictEqual(
		HashMap.size(
			pendingPlaces(failed, Option.some(progressAt(chapter, Option.some(Position.make({done: false, page: 5})), 9)))
		),
		1
	)
	const restarted = Progress.make(
		Struct.assign(progressAt(chapter, Option.some(Position.make({done: false, page: 1})), 0), {epoch: 'restarted'})
	)
	assert.isTrue(HashMap.isEmpty(pendingPlaces(failed, Option.some(restarted))))
})

it('reports a rejected turn without using it as saved progress or to open the reader', () => {
	const chapter = item(240, 8)
	const key = keyOf(chapter)
	const progress = progressAt(chapter, Option.some(Position.make({done: false, page: 2})), 1)
	const turn = ReadingIntent.cases.Turn.make({chapter: keyOf(chapter), page: 1})
	const rejected = pendingPlaces(
		HashMap.make([key, place(chapter, turn, PlaceState.cases.Stale.make({problem: 'The saved position changed.'}))]),
		Option.some(progress)
	)
	assert.deepStrictEqual(
		pipe(rejected, HashMap.get(key), Option.flatMap(problemOf)),
		Option.some('The saved position changed.')
	)
	assert.strictEqual(savedPage(openedPlace(chapter, rejected, Option.some(progress))), 2)
})

it('shows a mark only while it is on its way and never opens the reader at it', () => {
	const chapter = item(240, 8)
	const key = keyOf(chapter)
	const read = Option.some(Position.make({done: true, page: 7}))
	const progress = progressAt(chapter, read, 1)
	const saving = place(
		chapter,
		ReadingIntent.cases.Mark.make({chapter: keyOf(chapter), read: false}),
		PlaceState.cases.Saving.make({}),
		ProgressVersion.make({epoch: 'server', version: 1})
	)
	assert.deepStrictEqual(shownReading(Option.some(saving), read), Option.none())
	assert.strictEqual(savedPage(openedPlace(chapter, HashMap.make([key, saving]), Option.some(progress))), 7)
	const failed = Place.make(Struct.assign(saving, {state: PlaceState.cases.Failed.make({problem: 'Refused'})}))
	assert.deepStrictEqual(shownReading(Option.some(failed), read), read)
	assert.isTrue(isPending(saving) && !isPending(failed))
})

it('opens a saved page list at the newer of the two saved places, and at the first page once progress was cleared', () => {
	const chapter = ReadingChapter.make(
		Struct.assign(item(240, 4), {
			base: ProgressVersion.make({epoch: 'server', version: 7}),
			reading: Option.some(Position.make({done: false, page: 2}))
		})
	) satisfies ReadingChapter
	const key = keyOf(chapter)
	const manifest = Manifest.cases.Selected.make({chapter, key, revision: Option.none()})
	function opened(progress: Option.Option<Progress>) {
		return pipe(
			savedManifest(SavedChapters.make({catalogue: Option.none(), manifests: [manifest], progress}), key),
			Option.filter(Manifest.isAnyOf(['Selected'])),
			Option.map(shown => savedPage(shown.chapter))
		)
	}
	const nothingRead = {positions: HashMap.empty(), version: 6}
	assert.deepStrictEqual(opened(Option.none()), Option.some(2))
	assert.deepStrictEqual(opened(Option.some(Progress.make({...nothingRead, epoch: 'server'}))), Option.some(2))
	assert.deepStrictEqual(opened(Option.some(Progress.make({...nothingRead, epoch: 'restarted'}))), Option.some(0))
	const later = progressAt(chapter, Option.some(Position.make({done: false, page: 1})), 8)
	assert.deepStrictEqual(opened(Option.some(later)), Option.some(1))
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
