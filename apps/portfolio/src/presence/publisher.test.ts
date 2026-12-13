import {assert, it} from '@effect/vitest'

import {Context, Deferred, Effect, Fiber, Layer, Option, Queue, Stream, SubscriptionRef} from 'effect'

import {TestClock} from 'effect/testing'

import {cursorPublisher} from './screen.ts'

import {MoveVisitor} from '#presence/contract.ts'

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
			return withMoves(gate.pipe(Deferred.await, Stream.fromEffect, Stream.concat(Stream.never)), sink.send).pipe(
				Stream.runForEach(() => Queue.offer(scenes, undefined)),
				Effect.forkScoped
			)
		}
		const first = yield* Deferred.make<void>()
		const tab = yield* start(first)
		const last = MoveVisitor.make({x: 0.7, y: 0.9})
		yield* SubscriptionRef.set(moves, Option.some(MoveVisitor.make({x: 0.2, y: 0.4})))
		yield* SubscriptionRef.set(moves, Option.some(last))
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		yield* Deferred.succeed(first, undefined)
		yield* Queue.take(scenes)
		assert.deepStrictEqual(yield* Queue.take(sent), last)
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)

		yield* SubscriptionRef.set(moves, Option.some(MoveVisitor.make({x: 0.701, y: 0.9})))
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		yield* Fiber.interrupt(tab)
		const second = yield* Deferred.make<void>()
		yield* start(second)
		yield* Deferred.succeed(second, undefined)
		yield* Queue.take(scenes)
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)

		const next = MoveVisitor.make({x: 0.4, y: 0.3})
		yield* SubscriptionRef.set(moves, Option.some(next))
		assert.deepStrictEqual(yield* Queue.take(sent), next)
	})
)
