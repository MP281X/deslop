import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber, Number, Option, Ref, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {sharedRead} from './shared-read.ts'

it.effect(
	'a read that failed begins again, though a watcher asleep on its connection still holds it',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const broken = yield* Deferred.make<never, string>()
		// The first read fails once it is told to; the next one stands.
		const watched = yield* Ref.updateAndGet(reads, Number.increment).pipe(
			Effect.map(count =>
				Stream.concat(Stream.make(count), count === 1 ? Stream.fromEffect(Deferred.await(broken)) : Stream.never)
			),
			Stream.unwrap,
			sharedRead
		)
		const asleep = yield* Deferred.make<void>()
		yield* watched.pipe(
			Stream.runForEach(() => Effect.andThen(Deferred.succeed(asleep, undefined), Effect.never)),
			Effect.forkChild
		)
		yield* Deferred.await(asleep)
		const awake = yield* Effect.forkChild(Effect.flip(Stream.runDrain(watched)), {startImmediately: true})
		yield* Deferred.fail(broken, 'Storage failed')
		assert.strictEqual(yield* Fiber.join(awake), 'Storage failed')
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(yield* Stream.runHead(watched), Option.some(2))
	})
)
