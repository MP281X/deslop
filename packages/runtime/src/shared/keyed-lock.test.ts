import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber} from 'effect'

import {keyedLock} from './keyed-lock.ts'

it.effect(
	'one key runs one holder at a time while another key runs beside it',
	Effect.fnUntraced(function* () {
		const lock = yield* keyedLock<string>()
		const held = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const holder = yield* Effect.forkChild(
			lock('a', Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release)))
		)
		yield* Deferred.await(held)
		assert.strictEqual(yield* lock('b', Effect.succeed('b')), 'b')
		const waiter = yield* Effect.forkChild(lock('a', Effect.succeed('a')))
		yield* Effect.yieldNow
		assert.isUndefined(waiter.pollUnsafe())
		yield* Deferred.succeed(release, undefined)
		yield* Fiber.join(holder)
		assert.strictEqual(yield* Fiber.join(waiter), 'a')
	}, Effect.scoped)
)

it.effect(
	'an interrupted holder frees its key for the next caller',
	Effect.fnUntraced(function* () {
		const lock = yield* keyedLock<string>()
		const held = yield* Deferred.make<void>()
		const holder = yield* Effect.forkChild(lock('a', Effect.andThen(Deferred.succeed(held, undefined), Effect.never)))
		yield* Deferred.await(held)
		const waiter = yield* Effect.forkChild(lock('a', Effect.succeed('next')))
		yield* Fiber.interrupt(holder)
		assert.strictEqual(yield* Fiber.join(waiter), 'next')
		assert.strictEqual(yield* lock('a', Effect.succeed('again')), 'again')
	}, Effect.scoped)
)
