import {assert, it} from '@effect/vitest'

import {Context, Deferred, Duration, Effect, Fiber, Layer, RcMap, Ref, Semaphore} from 'effect'
import type {Scope} from 'effect'

import {TestClock} from 'effect/testing'

import {Upstreams} from './server.ts'

class Handshake extends Context.Service<Handshake, {connect: Effect.Effect<string, never, Scope.Scope>}>()(
	'@deslop/gateway/upstreams/server.test/Handshake'
) {}

const makeBorrower = Effect.fnUntraced(function* (layer: Layer.Layer<Handshake>) {
	const handshake = Context.get(yield* Layer.build(layer), Handshake)
	const sessions = yield* RcMap.make({idleTimeToLive: '1 hour', lookup: (_url: string) => handshake.connect})
	const lock = yield* Semaphore.make(1)
	return () => Effect.scoped(Upstreams.acquireSession(sessions, 'https://upstream.example.test/mcp', lock))
})

it.effect(
	'a stalled handshake returns at ten seconds and releases the lock before its slow cleanup',
	Effect.fnUntraced(function* () {
		const started = yield* Deferred.make<void>()
		const closed = yield* Deferred.make<void>()
		const attempts = yield* Ref.make(0)
		const connect = Effect.gen(function* () {
			if ((yield* Ref.updateAndGet(attempts, count => count + 1)) > 1) return 'ready'
			yield* Effect.acquireRelease(Deferred.succeed(started, undefined), () =>
				Effect.andThen(Effect.sleep('4 seconds'), Deferred.succeed(closed, undefined))
			)
			return yield* Effect.never
		})
		const acquire = yield* makeBorrower(Layer.mock(Handshake, {connect}))
		const attempt = yield* Effect.forkChild(Effect.timed(Effect.flip(acquire())))
		yield* Deferred.await(started)
		const waiting = yield* Effect.forkChild(Effect.timed(acquire()))
		yield* TestClock.adjust('9 seconds')
		assert.isFalse(yield* Deferred.isDone(closed))
		yield* TestClock.adjust('5 seconds')
		const [elapsed, failure] = yield* Fiber.join(attempt)
		const [wait, session] = yield* Fiber.join(waiting)
		assert.strictEqual(failure._tag, 'TimeoutError')
		assert.strictEqual(Duration.toMillis(elapsed), 10_000)
		assert.strictEqual(session, 'ready')
		assert.isAtMost(Duration.toMillis(wait), 10_000)
		assert.isTrue(yield* Deferred.isDone(closed))
		assert.strictEqual(yield* Ref.get(attempts), 2)
	}, Effect.scoped)
)

it.effect(
	'cancellation closes the abandoned setup before a new borrower completes a slow handshake',
	Effect.fnUntraced(function* () {
		const started = yield* Deferred.make<void>()
		const closed = yield* Deferred.make<void>()
		const next = yield* Deferred.make<void>()
		const connect = Effect.gen(function* () {
			const first = yield* Effect.acquireRelease(Deferred.succeed(started, undefined), isFirst => {
				if (isFirst) return Deferred.succeed(closed, undefined)
				return Effect.void
			})
			if (first) return yield* Effect.never
			assert.isTrue(yield* Deferred.isDone(closed))
			yield* Deferred.succeed(next, undefined)
			yield* Effect.sleep('9 seconds')
			return 'ready'
		})
		const acquire = yield* makeBorrower(Layer.mock(Handshake, {connect}))
		const abandoned = yield* Effect.forkChild(acquire())
		yield* Deferred.await(started)
		yield* Fiber.interrupt(abandoned)
		assert.isTrue(yield* Deferred.isDone(closed))
		const waiting = yield* Effect.forkChild(acquire())
		yield* Deferred.await(next)
		yield* TestClock.adjust('9 seconds')
		assert.strictEqual(yield* Fiber.join(waiting), 'ready')
	}, Effect.scoped)
)
