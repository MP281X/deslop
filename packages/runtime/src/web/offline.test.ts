import {assert, it} from '@effect/vitest'

import {Cause, Effect, MutableRef} from 'effect'

import {keptAsset, networkFirst} from './offline.ts'

function browserAnswer<A, E>(value: Effect.Effect<A, E>) {
	// oxlint-disable-next-line eslint/no-restricted-properties -- Stand in for a browser promise using an Effect test answer.
	return Effect.runPromise(value)
}

it.effect(
	'a server response is shown even if the cached shell is available',
	Effect.fnUntraced(function* () {
		const uses = MutableRef.make(0)
		const result = yield* Effect.promise(() =>
			networkFirst(browserAnswer(Effect.succeed(503)), () =>
				browserAnswer(Effect.sync(() => MutableRef.incrementAndGet(uses)))
			)
		)
		assert.strictEqual(result, 503)
		assert.strictEqual(MutableRef.get(uses), 0)
	})
)

it.effect(
	'a failed navigation fetch uses the cached shell',
	Effect.fnUntraced(function* () {
		assert.strictEqual(
			yield* Effect.promise(() =>
				networkFirst(browserAnswer(Effect.fail(new Cause.TimeoutError())), () =>
					browserAnswer(Effect.succeed('saved shell'))
				)
			),
			'saved shell'
		)
	})
)

it.effect(
	'uses the active cache first without looking at the retained caches',
	Effect.fnUntraced(function* () {
		const checked = MutableRef.make(false)
		assert.strictEqual(
			yield* Effect.promise(() =>
				keptAsset(
					'A',
					() =>
						browserAnswer(
							Effect.sync(() => {
								MutableRef.set(checked, true)
								return ['B']
							})
						),
					release => browserAnswer(Effect.succeed(release))
				)
			),
			'A'
		)
		assert.isFalse(MutableRef.get(checked))
	})
)

it.effect(
	'looks in a kept cache created after the active one on rollback',
	Effect.fnUntraced(function* () {
		assert.strictEqual(
			yield* Effect.promise(() =>
				keptAsset(
					'A',
					() => browserAnswer(Effect.succeed(['B'])),
					release => {
						if (release === 'B') return browserAnswer(Effect.succeed('B font'))
						return browserAnswer(Effect.undefined)
					}
				)
			),
			'B font'
		)
	})
)
