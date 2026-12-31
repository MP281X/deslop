import {assert, describe, it} from '@effect/vitest'

import {Array, Effect, Function, Option, pipe} from 'effect'

import {SEAL_REVEAL, exploredSeals, layoutSeals, pickClearedSeal} from './seals.ts'
import {Trail} from './trail.ts'

import {Country} from '#rules/country.ts'

describe('atlas shrine seals', () => {
	it.effect(
		'reveals uncleared and cleared shrines only inside explored footprints',
		Effect.fnUntraced(function* () {
			const country = new Country(Function.constant(1))
			const shrine = pipe(
				Array.range(-12, 12),
				near => Array.cartesian(near, near),
				Array.map(at => country.map.districts.of(at[0], at[1])),
				Array.findFirst(site => site?.kind === 'shrine'),
				Option.flatMap(Option.fromUndefinedOr),
				Option.getOrThrow
			)
			const trail = new Trail(yield* Effect.abortSignal)
			const view = {scale: 4, x: shrine.x, z: shrine.z}
			const viewport = {height: 800, width: 1000}

			// Unexplored shrine stays hidden even if cleared by a friend.
			assert.deepStrictEqual(exploredSeals({cleared: [shrine.key], country}, trail, view, viewport), [])

			// Footprint just outside reveal edge keeps the seal hidden.
			trail.walk({x: shrine.x + SEAL_REVEAL + 6, z: shrine.z})
			assert.deepStrictEqual(exploredSeals({cleared: [], country}, trail, view, viewport), [])

			// Footprint within reveal distance shows uncleared, then cleared when its key is present.
			trail.walk({x: shrine.x + 12, z: shrine.z})
			const uncleared = exploredSeals({cleared: [], country}, trail, view, viewport)
			assert.isTrue(Array.some(uncleared, seal => seal.key === shrine.key && !seal.cleared))
			const cleared = exploredSeals({cleared: [shrine.key], country}, trail, view, viewport)
			assert.isTrue(Array.some(cleared, seal => seal.key === shrine.key && seal.cleared))
		})
	)

	it('offsets a seal clear of an overlapping player arrow while keeping its true anchor', () => {
		const view = {scale: 5, x: 100, z: 200}
		const viewport = {height: 800, width: 800}
		const seal = Option.getOrThrow(
			Array.head(layoutSeals([{cleared: true, key: 10, x: 100, z: 200}], view, viewport, {x: 100, z: 200}))
		)
		assert.isTrue(seal.offset)
		assert.strictEqual(seal.ax, 0)
		assert.strictEqual(seal.ay, 0)
		assert.isAtLeast(Math.hypot(seal.vx, seal.vy), 26)
	})

	it('separates colliding seals and only picks cleared seals on tap', () => {
		const view = {scale: 1, x: 0, z: 0}
		const viewport = {height: 800, width: 800}
		const placed = layoutSeals(
			[
				{cleared: false, key: 10, x: 60, z: 0},
				{cleared: true, key: 11, x: 62, z: 0}
			],
			view,
			viewport,
			{x: -200, z: 0}
		)
		const cleared = Option.getOrThrow(Array.findFirst(placed, seal => seal.key === 11))
		const uncleared = Option.getOrThrow(Array.findFirst(placed, seal => seal.key === 10))
		assert.isAtLeast(Math.hypot(cleared.vx - uncleared.vx, cleared.vy - uncleared.vy), 24)
		// Cleared seal is painted on top (last in returned order).
		assert.strictEqual(Option.getOrThrow(Array.last(placed)).key, 11)
		// Tapping uncleared seal returns none; tapping cleared seal returns it.
		assert.isTrue(Option.isNone(pickClearedSeal(placed, uncleared.vx, uncleared.vy)))
		assert.strictEqual(Option.getOrThrow(pickClearedSeal(placed, cleared.vx, cleared.vy)).key, 11)
	})
})
