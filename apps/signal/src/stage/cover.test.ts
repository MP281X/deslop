import {assert, it} from '@effect/vitest'

import {Array, Duration, Effect, Fiber, Option} from 'effect'

import {TestClock} from 'effect/testing'

import {makeCover} from './cover.ts'
import type {Look} from './cover.ts'

const lifting = Effect.gen(function* () {
	const looks = Array.empty<Look>()
	const cover = yield* makeCover({
		clears: Effect.sleep('300 millis'),
		fills: Effect.sleep('160 millis'),
		shows: look => {
			looks[looks.length] = look
		}
	})
	return {cover, looks}
})

it.effect.each(Array.range(0, 24))(
	'is gone in play, whenever the graphics that lifted it are lost: after %d times 20 ms',
	Effect.fnUntraced(function* (nth) {
		const page = yield* lifting
		const first = yield* Effect.forkChild(page.cover.lifts)
		yield* TestClock.adjust(Duration.millis(20 * nth))
		yield* Fiber.interrupt(first)
		// The next graphics are there before anybody had to wait.
		const second = yield* Effect.forkChild(page.cover.lifts)
		yield* TestClock.adjust('460 millis')
		yield* Fiber.join(second)
		assert.deepStrictEqual(page.looks, ['', 'clear', 'done'])
		assert.isTrue(page.cover.is('play'))
	}, Effect.scoped)
)

it.effect.each(Array.range(0, 24))(
	'is gone once the wait that broke into the lift is over: after %d times 20 ms',
	Effect.fnUntraced(function* (nth) {
		const page = yield* lifting
		yield* Effect.forkChild(page.cover.lifts)
		yield* TestClock.adjust(Duration.millis(20 * nth))
		page.cover.sits('ours')
		assert.deepStrictEqual(Array.last(page.looks), Option.some('paused'))
		page.cover.rises()
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(Array.last(page.looks), Option.some('done'))
	}, Effect.scoped)
)
