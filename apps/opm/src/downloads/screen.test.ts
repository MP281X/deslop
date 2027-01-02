import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Fiber, Function, HashSet, MutableRef, Option, Stream, Struct} from 'effect'

import {
	askAgain,
	chapterFolder,
	chaptersToDrop,
	downloadPage,
	fillChapter,
	makePriorityGate,
	pictureLost,
	retried
} from './screen.ts'

import {ChapterNumber, keyOf} from '#chapters/contract.ts'
import {initialModel} from '#chapters/screen.ts'
import {PageDevice, PageDeviceError} from '#chapters/shared.ts'
import {OpmRoute} from '#library/screen.ts'

const CHAPTER = keyOf({number: ChapterNumber.make(253), series: 'manga'})
const PAGE = {chapter: CHAPTER, gone: false, src: '253/1'}
const EMPTY = initialModel(OpmRoute.NotFound({params: {'*': ''}}))

it('asks for a picture four times, then leaves it missing until somebody wants it again', () => {
	const tries = Array.scan(Array.range(0, 3), EMPTY, (model, times) =>
		pictureLost(retried(model, {src: PAGE.src, times}), PAGE)
	)
	assert.deepStrictEqual(
		Array.map(tries, model => model.lost[PAGE.src]?.state),
		[undefined, 'waits', 'waits', 'waits', 'missing']
	)
	const missing = Array.lastNonEmpty(tries)
	assert.strictEqual(askAgain(missing, lost => lost.chapter !== PAGE.chapter).lost[PAGE.src]?.state, 'missing')
	const again = askAgain(missing, lost => lost.chapter === PAGE.chapter)
	assert.strictEqual(again.lost[PAGE.src]?.state, 'asked')
	const waiting = pictureLost(again, PAGE)
	assert.strictEqual(waiting.lost[PAGE.src]?.state, 'waits')
	// The wait that was under way before is no longer its own.
	assert.strictEqual(retried(waiting, {src: PAGE.src, times: 3}), waiting)
})

it('counts a cover and the page it is as one while it waits', () => {
	const cover = pictureLost(EMPTY, PAGE)
	assert.strictEqual(pictureLost(cover, PAGE), cover)
})

it('never asks again for a picture its host does not have', () => {
	const gone = pictureLost(pictureLost(EMPTY, PAGE), {...PAGE, gone: true})
	assert.strictEqual(gone.lost[PAGE.src]?.state, 'gone')
	assert.strictEqual(askAgain(gone, Function.constTrue).lost[PAGE.src]?.state, 'gone')
	assert.strictEqual(pictureLost(gone, PAGE), gone)
})

it.effect.each([true, false])(
	'asks the device once for a page, and says whether its host has none: %s',
	Effect.fnUntraced(function* (refused) {
		const told = yield* downloadPage({chapter: CHAPTER, index: 2, renderer: 1, src: PAGE.src}).pipe(
			Stream.runCollect,
			Effect.provideService(PageDevice, {
				drop: () => Effect.void,
				open: () => Effect.fail(PageDeviceError.make({cause: 'lost', refused}))
			})
		)
		assert.deepStrictEqual(Array.map(told, Struct.pick(['gone', 'uri'])), [{gone: refused, uri: Option.none()}])
	})
)

it('drops whole chapters in least-recently-used order while keeping the active chapter', () => {
	assert.strictEqual(chapterFolder(CHAPTER), 'manga-253')
	const entries = [
		{bytes: 40, name: 'manga-250', used: 10},
		{bytes: 40, name: 'manga-251', used: 20},
		{bytes: 40, name: 'manga-252', used: 30},
		{bytes: 40, name: 'manga-253', used: 5}
	]
	// Active chapter is protected even if its timestamp is oldest; budget keeps 2 chapters total (80 bytes).
	assert.deepStrictEqual(chaptersToDrop(entries, {bytes: 80, chapters: 10}, HashSet.make('manga-253')), [
		'manga-251',
		'manga-250'
	])
	// Chapter count limit drops oldest beyond limit.
	assert.deepStrictEqual(chaptersToDrop(entries, {bytes: 1000, chapters: 2}, HashSet.make('manga-253')), [
		'manga-251',
		'manga-250'
	])
	// Strict LRU: a smaller older chapter does not outlive a dropped newer one.
	const varied = [
		{bytes: 10, name: 'manga-250', used: 10},
		{bytes: 70, name: 'manga-251', used: 20},
		{bytes: 50, name: 'manga-252', used: 30}
	]
	assert.deepStrictEqual(chaptersToDrop(varied, {bytes: 100, chapters: 10}, HashSet.empty()), [
		'manga-251',
		'manga-250'
	])
})

it.effect(
	'lets foreground requests ahead of background fill, promotes queued background waiters, and never leaks a slot on interruption',
	Effect.fnUntraced(function* () {
		const gate = makePriorityGate(1)
		const order = MutableRef.make(Array.empty<string>())
		function record(label: string) {
			return Effect.sync(() => MutableRef.update(order, list => [...list, label]))
		}
		const hold = yield* Deferred.make<void>()
		const first = yield* Effect.forkChild(
			gate.run(Effect.andThen(Deferred.await(hold), record('first')), {background: true})
		)
		yield* Effect.yieldNow
		const promote = MutableRef.make(Option.none<() => void>())
		const promoted = yield* Effect.forkChild(
			gate.run(record('promoted'), {
				background: true,
				onWaiter: fn => {
					MutableRef.set(promote, Option.some(fn))
				}
			})
		)
		const bg = yield* Effect.forkChild(gate.run(record('bg'), {background: true}))
		const cancelled = yield* Effect.forkChild(gate.run(record('cancelled'), {background: false}))
		const fg = yield* Effect.forkChild(gate.run(record('fg'), {background: false}))
		yield* Effect.yieldNow
		Option.map(MutableRef.get(promote), fn => fn())
		yield* Fiber.interrupt(cancelled)
		yield* Deferred.succeed(hold, undefined)
		yield* Fiber.joinAll([first, promoted, bg, fg])
		assert.deepStrictEqual(MutableRef.get(order), ['first', 'fg', 'promoted', 'bg'])
	})
)

it.live(
	'fills a chapter in background and reports pages refused by their host without retrying them',
	Effect.fnUntraced(function* () {
		const calls = MutableRef.make(Array.empty<{readonly background: boolean; readonly src: string}>())
		const refused = yield* fillChapter([
			{chapter: CHAPTER, src: '253/1'},
			{chapter: CHAPTER, src: '253/2'}
		]).pipe(
			Stream.runCollect,
			Effect.provideService(PageDevice, {
				drop: () => Effect.void,
				open: (page, options) =>
					Effect.suspend(() => {
						MutableRef.update(calls, list => [...list, {background: options.background, src: page.src}])
						if (page.src === '253/2') return Effect.fail(PageDeviceError.make({cause: '404', refused: true}))
						return Effect.succeed(`file:///${page.src}`)
					})
			})
		)
		assert.deepStrictEqual(MutableRef.get(calls), [
			{background: true, src: '253/1'},
			{background: true, src: '253/2'}
		])
		assert.deepStrictEqual(Array.fromIterable(refused), [{chapter: CHAPTER, gone: true, src: '253/2'}])
	})
)
