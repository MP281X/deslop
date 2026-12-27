import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Option, Queue, Stream} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {ownCursorAtom, withMoves} from './screen.ts'

import {MoveVisitor} from '#presence/contract.ts'

it.effect(
	'publishes a pending move on join and never jitter around the last one',
	Effect.fnUntraced(function* () {
		const previous = Option.some(MoveVisitor.make({x: 0.1, y: 0.8}))
		const registry = AtomRegistry.make()
		registry.set(ownCursorAtom, previous)
		const sent = yield* Queue.unbounded<MoveVisitor>()
		const scenes = yield* Queue.unbounded<void>()
		const first = yield* Deferred.make<void>()
		yield* withMoves(
			registry,
			() => first.pipe(Deferred.await, Stream.fromEffect, Stream.concat(Stream.never)),
			move => Effect.asVoid(Queue.offer(sent, move))
		).pipe(
			Stream.runForEach(() => Queue.offer(scenes, undefined)),
			Effect.forkScoped
		)
		yield* TestClock.adjust('1 milli')
		const last = MoveVisitor.make({x: 0.7, y: 0.9})
		registry.set(ownCursorAtom, Option.some(MoveVisitor.make({x: 0.2, y: 0.4})))
		registry.set(ownCursorAtom, Option.some(last))
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		yield* Deferred.succeed(first, undefined)
		yield* Queue.take(scenes)
		assert.deepStrictEqual(yield* Queue.take(sent), last)
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)

		registry.set(ownCursorAtom, Option.some(MoveVisitor.make({x: 0.701, y: 0.9})))
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		const next = MoveVisitor.make({x: 0.4, y: 0.3})
		registry.set(ownCursorAtom, Option.some(next))
		assert.deepStrictEqual(yield* Queue.take(sent), next)
	})
)

it.effect(
	'a reconnect does not replay the resting pointer over a sibling tab',
	Effect.fnUntraced(function* () {
		const at = Option.some(MoveVisitor.make({x: 0.6, y: 0.4}))
		const sent = yield* Queue.unbounded<MoveVisitor>()
		const registry = AtomRegistry.make()
		registry.set(ownCursorAtom, at)
		yield* withMoves(
			registry,
			() => Stream.fail('offline'),
			move => Effect.asVoid(Queue.offer(sent, move))
		).pipe(Stream.runDrain, Effect.flip)
		assert.deepStrictEqual(registry.get(ownCursorAtom), at)
		yield* withMoves(
			registry,
			point => {
				assert.deepStrictEqual(point, at)
				return Stream.concat(Stream.succeed(undefined), Stream.never)
			},
			move => Effect.asVoid(Queue.offer(sent, move))
		).pipe(Stream.runDrain, Effect.forkScoped)
		yield* TestClock.adjust('50 millis')
		assert.strictEqual(yield* Queue.size(sent), 0)
		assert.deepStrictEqual(registry.get(ownCursorAtom), Option.none())
	})
)
