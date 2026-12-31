import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, Option, Stream, Struct} from 'effect'

import {askAgain, downloadPage, pictureLost, retried} from './screen.ts'

import {ChapterNumber, keyOf} from '#chapters/contract.ts'
import {initialModel} from '#chapters/screen.ts'
import {PageDevice, PageDeviceError} from '#chapters/shared.ts'
import {OpmRoute} from '#library/screen.ts'

const PAGE = {chapter: keyOf({number: ChapterNumber.make(253), series: 'manga'}), gone: false, src: '253/1'}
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
		const told = yield* downloadPage({index: 2, renderer: 1, src: PAGE.src}).pipe(
			Stream.runCollect,
			Effect.provideService(PageDevice, {
				drop: () => Effect.void,
				open: () => Effect.fail(PageDeviceError.make({cause: 'lost', refused}))
			})
		)
		assert.deepStrictEqual(Array.map(told, Struct.pick(['gone', 'uri'])), [{gone: refused, uri: Option.none()}])
	})
)
