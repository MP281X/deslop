import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Ref} from 'effect'

import {TestClock} from 'effect/testing'

import {deletionOrder} from './deletion-order.ts'

it.effect(
	'settles an Undo after its delete, even when the server runs it first, and the next delete after both',
	Effect.fnUntraced(function* () {
		const order = yield* deletionOrder
		const there = yield* Ref.make(true)
		// A delete that waits on the way, as while the server asks who the caller is.
		const remove = Effect.andThen(Effect.sleep('200 millis'), Ref.set(there, false))
		const restore = Ref.set(there, true)

		const first = yield* Effect.forkChild(order.remove('a', remove), {startImmediately: true})
		const undo = yield* Effect.forkChild(order.restore('a', 'pending', restore), {startImmediately: true})
		// Another item never waits for this one.
		yield* order.remove('b', Effect.void)
		yield* TestClock.adjust('200 millis')
		yield* Fiber.join(first)
		yield* Fiber.join(undo)
		assert.isTrue(yield* Ref.get(there))

		const again = yield* Effect.forkChild(order.remove('a', remove), {startImmediately: true})
		const back = yield* Effect.forkChild(order.restore('a', 'pending', restore), {startImmediately: true})
		const last = yield* Effect.forkChild(order.remove('a', remove), {startImmediately: true})
		yield* TestClock.adjust('400 millis')
		yield* Fiber.join(again)
		yield* Fiber.join(back)
		yield* Fiber.join(last)
		assert.isFalse(yield* Ref.get(there))
	}, Effect.scoped)
)
