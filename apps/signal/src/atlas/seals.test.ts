import {assert, describe, it} from '@effect/vitest'

import {Array, Effect, Function, Option, Predicate, Struct} from 'effect'

import {SEAL_REVEAL, exploredSeals, layoutSeals, pickClearedSeal} from './seals.ts'
import type {AtlasView} from './seals.ts'
import {Trail} from './trail.ts'

import {Country} from '#rules/country.ts'
import type {Land} from '#rules/land.ts'
import {createTestLand, testEncounter} from '#test/land.ts'

const SCREEN = {height: 800, width: 1000}
function beaten(land: Land, trail: Trail, view: AtlasView, keys: readonly number[]) {
	return Array.filter(exploredSeals(land, trail, view, SCREEN, keys), seal => seal.sign === 'beaten')
}

describe('atlas shrine seals', () => {
	it.effect(
		'reveals uncleared and cleared shrines only inside explored footprints',
		Effect.fnUntraced(function* () {
			const country = new Country(Function.constant(1))
			const found: {shrine: ReturnType<Country['site']>} = {shrine: undefined}
			for (const i of Array.range(-12, 12)) {
				for (const j of Array.range(-12, 12)) {
					if (Predicate.isUndefined(found.shrine)) {
						const site = country.map.district(i, j)
						if (site?.kind === 'shrine') found.shrine = site
					}
				}
			}
			const shrine = Option.getOrThrow(Option.fromUndefinedOr(found.shrine))
			const land = country.land(createTestLand())
			const trail = new Trail(yield* Effect.abortSignal)
			const view = {scale: 4, x: shrine.x, z: shrine.z}
			const viewport = {height: 800, width: 1000}

			// Unexplored shrine stays hidden even if cleared by a friend.
			assert.deepStrictEqual(exploredSeals(land, trail, view, viewport, [shrine.key]), [])

			// Footprint just outside reveal edge keeps the seal hidden.
			trail.walk({x: shrine.x + SEAL_REVEAL + 6, z: shrine.z})
			assert.deepStrictEqual(exploredSeals(land, trail, view, viewport, []), [])

			// Footprint within reveal distance shows uncleared, then cleared when its key is present.
			trail.walk({x: shrine.x + 12, z: shrine.z})
			const uncleared = exploredSeals(land, trail, view, viewport, [])
			assert.isTrue(Array.some(uncleared, seal => seal.key === shrine.key && seal.sign === 'sealed'))
			const cleared = exploredSeals(land, trail, view, viewport, [shrine.key])
			assert.isTrue(Array.some(cleared, seal => seal.key === shrine.key && seal.sign === 'cleared'))
		})
	)

	it.effect(
		'marks the ground of a beaten boss where somebody has walked, and never offers to travel there',
		Effect.fnUntraced(function* () {
			const country = new Country(Function.constant(1))
			const hand = testEncounter({x: 300, y: 0, yaw: 0, z: 10}, {population: ['doorman']})
			const land = {...country.land(createTestLand()), encounters: [hand]}
			const fight = Option.getOrThrow(Option.fromUndefinedOr(country.arena('sentinel', 0, 0)))
			const trail = new Trail(yield* Effect.abortSignal)
			for (const one of [hand, fight]) {
				const view = {scale: 4, x: one.at.x, z: one.at.z}
				const keys = [0, fight.key]
				assert.deepStrictEqual(beaten(land, trail, view, keys), [])
				trail.walk({x: one.at.x, z: one.at.z})
				assert.deepStrictEqual(Array.map(beaten(land, trail, view, keys), Struct.get('key')), [one.key])
				const placed = layoutSeals(beaten(land, trail, view, keys), view, SCREEN, {x: view.x + 100, z: view.z})
				assert.isTrue(Option.isNone(pickClearedSeal(placed, 0, 0)))
				assert.deepStrictEqual(beaten(land, trail, view, []), [])
			}
		})
	)

	it('offsets a seal clear of an overlapping player arrow while keeping its true anchor', () => {
		const view = {scale: 5, x: 100, z: 200}
		const viewport = {height: 800, width: 800}
		const seal = Option.getOrThrow(
			Array.head(layoutSeals([{key: 10, sign: 'cleared', x: 100, z: 200}], view, viewport, {x: 100, z: 200}))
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
				{key: 10, sign: 'sealed', x: 60, z: 0},
				{key: 11, sign: 'cleared', x: 62, z: 0}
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
