import {assert, it} from '@effect/vitest'

import {Array, Effect, Ref, Schedule, Stream, pipe} from 'effect'

import {foldDeltas} from './delta-stream.ts'

it.effect(
	'emits only folded deltas and starts empty again after a retry',
	Effect.fnUntraced(function* () {
		// Only the first subscription fails, after two deltas.
		const deltas = yield* Effect.map(Ref.make(false), opened =>
			Stream.unwrap(
				pipe(
					opened,
					Ref.getAndSet(true),
					Effect.map(alreadyOpened => {
						if (alreadyOpened) return Stream.make(3)
						return Stream.concat(Stream.make(1, 2), Stream.fail('offline'))
					})
				)
			)
		)
		const shown = yield* pipe(
			foldDeltas(deltas, (items: readonly number[], delta) => [...items, delta]),
			Stream.retry($ => Schedule.while($(Schedule.recurs(1)), metadata => metadata.input === 'offline')),
			Stream.runCollect
		)
		assert.deepStrictEqual(Array.fromIterable(shown), [[1], [1, 2], [3]])
	})
)
