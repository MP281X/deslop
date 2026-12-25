import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Exit, Fiber, Number, Option, Ref, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {sharedRead} from './shared-read.ts'

it.effect(
	'a read that failed or crashed begins again, though a watcher asleep on its connection still holds it',
	Effect.fnUntraced(function* () {
		for (const end of [Effect.fail('Storage failed'), Effect.die('A bug')]) {
			const reads = yield* Ref.make(0)
			const broken = yield* Deferred.make<void>()
			// The first read ends once it is told to; the next one stands.
			const watched = yield* Ref.updateAndGet(reads, Number.increment).pipe(
				Effect.map(count =>
					Stream.concat(
						Stream.make(count),
						count === 1 ? broken.pipe(Deferred.await, Effect.andThen(end), Stream.fromEffect) : Stream.never
					)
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
			const awake = yield* Effect.forkChild(Effect.exit(Stream.runDrain(watched)), {startImmediately: true})
			yield* Deferred.succeed(broken, undefined)
			assert.isTrue(Exit.isFailure(yield* Fiber.join(awake)))
			yield* TestClock.adjust('1 second')
			assert.deepStrictEqual(yield* Stream.runHead(watched), Option.some(2))
		}
	})
)
