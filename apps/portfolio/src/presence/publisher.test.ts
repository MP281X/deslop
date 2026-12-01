import {assert, it} from '@effect/vitest'

import {Context, Deferred, Effect, Fiber, Layer, Option, Queue, Stream, SubscriptionRef, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {cursorPublisher} from './screen.ts'

import type {MoveVisitor} from '#presence/contract.ts'

class CursorSink extends Context.Service<CursorSink, {readonly send: (move: MoveVisitor) => Effect.Effect<void>}>()(
	'@deslop/portfolio/presence/publisher.test/CursorSink'
) {}

it.effect(
	'publishes a pending move on join but never replays jitter around the last published position',
	Effect.fnUntraced(function* () {
		const moves = yield* SubscriptionRef.make(Option.none<MoveVisitor>())
		const sent = yield* Queue.unbounded<MoveVisitor>()
		const scenes = yield* Queue.unbounded<void>()
		const withMoves = yield* cursorPublisher(SubscriptionRef.changes(moves))
		const sink = Context.get(
			yield* Layer.build(Layer.mock(CursorSink, {send: move => Effect.asVoid(Queue.offer(sent, move))})),
			CursorSink
		)
		function start(gate: Deferred.Deferred<void>) {
			return pipe(
				withMoves(Stream.concat(Stream.fromEffect(Deferred.await(gate)), Stream.never), sink.send),
				Stream.runForEach(() => Queue.offer(scenes, undefined)),
				Effect.forkScoped
			)
		}
		const first = yield* Deferred.make<void>()
		const tab = yield* start(first)
		const last = {x: 0.7, y: 0.9}
		yield* SubscriptionRef.set(moves, Option.some({x: 0.2, y: 0.4}))
		yield* SubscriptionRef.set(moves, Option.some(last))
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		yield* Deferred.succeed(first, undefined)
		yield* Queue.take(scenes)
		assert.deepStrictEqual(yield* Queue.take(sent), last)
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)

		yield* SubscriptionRef.set(moves, Option.some({x: 0.701, y: 0.9}))
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		yield* Fiber.interrupt(tab)
		const second = yield* Deferred.make<void>()
		yield* start(second)
		yield* Deferred.succeed(second, undefined)
		yield* Queue.take(scenes)
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)

		const next = {x: 0.4, y: 0.3}
		yield* SubscriptionRef.set(moves, Option.some(next))
		assert.deepStrictEqual(yield* Queue.take(sent), next)
	})
)
