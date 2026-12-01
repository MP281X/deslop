import {assert, it} from '@effect/vitest'

import {Array, Boolean, DateTime, Deferred, Duration, Effect, Function, Number, Option, Ref, Stream, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import type {TimeFrame} from '@deslop/runtime/shared/time'

import {shareUsageWindows, usageWindow} from './window.ts'

const TEST_USAGE = {testGatewayUsage: [1]}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly testGatewayUsage: number
	}
}

function atMinute(minute: number) {
	return Duration.toMillis(Duration.minutes(minute))
}

it.layer(Reactivity.layer)(test => {
	test.effect(
		'uses aligned bucket edges, including the elapsed part of this bucket',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(90_000)
			const window = Option.getOrThrow(yield* Stream.runHead(usageWindow('10m', [], () => Effect.succeed('report'))))
			assert.strictEqual(window.report, 'report')
			assert.strictEqual(DateTime.toEpochMillis(window.range.to), atMinute(2))
			assert.strictEqual(DateTime.toEpochMillis(window.range.sampledAt), 90_000)
			assert.strictEqual(DateTime.toEpochMillis(window.range.from), atMinute(-8))
			assert.strictEqual(window.range.count, 10)
			assert.isTrue(Duration.equals(window.range.size, Duration.minutes(1)))
		})
	)

	test.effect(
		'shares identical owner and range reads, not different owners or ranges; reconnect reads fresh',
		Effect.fnUntraced(function* () {
			const computations = yield* Ref.make(0)
			const usage = yield* shareUsageWindows((scope: {owner: string; period: TimeFrame}) =>
				usageWindow(scope.period, [], Function.constant(Ref.updateAndGet(computations, Number.increment)))
			)
			function sample(owner: string, period: TimeFrame) {
				return Effect.map(Stream.runHead(usage({owner, period})), head => Option.getOrThrow(head).report)
			}
			yield* Effect.scoped(
				Effect.gen(function* () {
					const ready = yield* Deferred.make<void>()
					yield* pipe(
						usage({owner: 'one', period: '24h'}),
						Stream.runForEach(Function.constant(Deferred.succeed(ready, undefined))),
						Effect.forkScoped
					)
					yield* Deferred.await(ready)
					assert.strictEqual(yield* sample('one', '24h'), 1)
					assert.strictEqual(yield* sample('one', '7d'), 2)
					assert.strictEqual(yield* sample('two', '24h'), 3)
				})
			)
			assert.strictEqual(yield* sample('one', '24h'), 4)
		})
	)

	test.effect(
		'reads committed changes and expires the oldest bucket without per-minute reads',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(atMinute(2))
			const changed = yield* Ref.make(false)
			const counts = yield* Ref.make<readonly number[]>([])
			const first = yield* Deferred.make<void>()
			const updated = yield* Deferred.make<void>()
			const rolled = yield* Deferred.make<void>()
			// The first call occupies the soon-to-expire oldest bucket. The second arrives on invalidation.
			yield* pipe(
				usageWindow(
					'24h',
					TEST_USAGE,
					Effect.fnUntraced(function* (range) {
						return pipe(
							yield* Ref.get(changed),
							Boolean.match({
								onFalse: Function.constant([atMinute(15 - 24 * 60)]),
								onTrue: Function.constant([atMinute(15 - 24 * 60), atMinute(12)])
							}),
							Array.countBy(
								Number.between({
									maximum: DateTime.toEpochMillis(range.to) - 1,
									minimum: DateTime.toEpochMillis(range.from)
								})
							)
						)
					})
				),
				Stream.runForEach(
					Effect.fnUntraced(function* (snapshot) {
						const values = yield* Ref.updateAndGet(counts, Array.append(snapshot.report))
						if (values.length === 1) return yield* Deferred.succeed(first, undefined)
						if (values.length === 2) return yield* Deferred.succeed(updated, undefined)
						return yield* Deferred.succeed(rolled, undefined)
					})
				),
				Effect.forkScoped
			)
			yield* Deferred.await(first)
			yield* TestClock.setTime(atMinute(12))
			assert.deepEqual(yield* Ref.get(counts), [1])
			yield* Ref.set(changed, true)
			yield* Reactivity.invalidate(TEST_USAGE)
			yield* Deferred.await(updated)
			assert.deepEqual(yield* Ref.get(counts), [1, 2])
			yield* TestClock.setTime(atMinute(15) + 1)
			yield* Deferred.await(rolled)
			assert.deepEqual(yield* Ref.get(counts), [1, 2, 1])
		})
	)
})
