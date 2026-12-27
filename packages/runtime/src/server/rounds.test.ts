import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, MutableRef, Option, Predicate, Queue, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {everySoOften, layerStartup, round, starting} from './rounds.ts'

const inspect = Effect.withSpan(Effect.currentSpan, 'Spec.step')
const boot = Effect.gen(function* () {
	const child = yield* inspect
	const request = yield* Effect.withSpan(Effect.currentSpan, 'Spec.request', {kind: 'server'})
	assert.isTrue(Option.isNone(request.parent))
	yield* round(
		'Spec.round',
		{changed: Function.constFalse},
		Effect.gen(function* () {
			const current = yield* Effect.currentSpan
			assert.isTrue(Option.isNone(current.parent))
			assert.isTrue(current.sampled)
			assert.strictEqual((yield* inspect).status._tag, 'Ended')
		})
	)
	return child
})

it.layer(layerStartup)(test =>
	test.effect(
		'parents only bare startup work and ends each step before its round',
		Effect.fnUntraced(function* () {
			const bare = yield* starting(boot)
			assert.isTrue(
				Option.exists(
					bare.parent,
					parent =>
						Predicate.isTagged(parent, 'Span') &&
						parent.name === 'Server.start' &&
						Predicate.isTagged(parent.status, 'Ended')
				)
			)
			assert.isTrue(Option.isNone((yield* inspect).parent))
		})
	)
)

it.effect('runs at start, at each interval and once for however many wakes came during a round, past a failure', () =>
	Effect.scoped(
		Effect.gen(function* () {
			const rounds = MutableRef.make(0)
			const wake = yield* Queue.unbounded<void>()
			yield* everySoOften(
				'Spec.rounds',
				{every: '1 minute', failed: 'The round failed', when: Stream.fromQueue(wake)},
				Effect.gen(function* () {
					if (MutableRef.incrementAndGet(rounds) === 1) return yield* Effect.fail('no')
					yield* Effect.sleep('1 second')
					return false
				})
			)
			yield* TestClock.adjust('59 seconds')
			assert.strictEqual(MutableRef.get(rounds), 1)
			yield* TestClock.adjust('1 second')
			assert.strictEqual(MutableRef.get(rounds), 2)
			yield* Queue.offerAll(wake, Array.makeBy(3, Function.constUndefined))
			yield* TestClock.adjust('30 seconds')
			assert.strictEqual(MutableRef.get(rounds), 3)
		})
	)
)
