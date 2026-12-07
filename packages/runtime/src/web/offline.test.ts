import {assert, it} from '@effect/vitest'

import {Array, Boolean, Cause, Effect, FiberSet, MutableRef, pipe} from 'effect'

import {keptAsset, networkFirst, nextActivation} from './offline.ts'

it.effect(
	'a server response is shown even if the cached shell is available',
	Effect.fnUntraced(function* () {
		// Browser promises, answered by Effects.
		const browserAnswer = yield* FiberSet.makeRuntimePromise()
		const uses = MutableRef.make(0)
		const result = yield* Effect.promise(() =>
			networkFirst(browserAnswer(Effect.succeed(503)), () => {
				MutableRef.incrementAndGet(uses)
				return browserAnswer(Effect.succeed(MutableRef.get(uses)))
			})
		)
		assert.strictEqual(result, 503)
		assert.strictEqual(MutableRef.get(uses), 0)
	})
)

it.effect(
	'a failed navigation fetch uses the cached shell',
	Effect.fnUntraced(function* () {
		// Browser promises, answered by Effects.
		const browserAnswer = yield* FiberSet.makeRuntimePromise()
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
		// Browser promises, answered by Effects.
		const browserAnswer = yield* FiberSet.makeRuntimePromise()
		const checked = MutableRef.make(false)
		assert.strictEqual(
			yield* Effect.promise(() =>
				keptAsset(
					'A',
					() => {
						MutableRef.set(checked, true)
						return browserAnswer(Effect.succeed(['B']))
					},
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
		// Browser promises, answered by Effects.
		const browserAnswer = yield* FiberSet.makeRuntimePromise()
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

function keptDuring(deployments: readonly string[]) {
	const [, kept] = Array.mapAccum(deployments, Array.empty<{name: string; sequence: number}>(), (releases, current) => {
		// CacheStorage keeps creation order even when an existing cache becomes active again.
		const installed = pipe(
			releases,
			Array.some(release => release.name === current),
			Boolean.match({onFalse: () => Array.append(releases, {name: current, sequence: 0}), onTrue: () => releases})
		)
		const next = nextActivation(current, installed)
		const retained = Array.flatMap(installed, release => {
			if (release.name === current) return [{name: current, sequence: next.sequence}]
			if (release.name === next.previous) return [release]
			return []
		})
		return [retained, Array.map(retained, release => release.name)]
	})
	return kept
}

it('keeps the previous active release across successive deploys', () => {
	assert.deepStrictEqual(keptDuring(['A', 'B', 'C']), [['A'], ['A', 'B'], ['B', 'C']])
})

it('remembers that a rolled-back release activated most recently', () => {
	assert.deepStrictEqual(keptDuring(['A', 'B', 'A', 'C']), [['A'], ['A', 'B'], ['A', 'B'], ['A', 'C']])
})

it('keeps activation order across repeated rollbacks', () => {
	assert.deepStrictEqual(keptDuring(['A', 'B', 'A', 'B', 'A', 'C', 'A', 'C', 'A', 'D']), [
		['A'],
		['A', 'B'],
		['A', 'B'],
		['A', 'B'],
		['A', 'B'],
		['A', 'C'],
		['A', 'C'],
		['A', 'C'],
		['A', 'C'],
		['A', 'D']
	])
})
