import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {exactCos, exactSin} from './exact.ts'
import {GAP, atFront, keeperContact, keeperStep} from './keeper-strikes.ts'
import type {Motion} from './motion.ts'
import {SENTINEL_MOVES, STALKER_MOVES} from './motions-keepers.ts'
import {HZ} from './wire.ts'

it('passes each patch of rock once, outside the visible break', () => {
	const water: Motion = SENTINEL_MOVES.motions.breakwater
	const claws: Motion = STALKER_MOVES.motions.close
	const ticks = Array.range(0, 240)
	for (const distance of [1.01, 2.24, 4.87, 6.99]) {
		const out = Array.filter(ticks, t => atFront(water, t / HZ, {x: 0, z: distance}, 0))
		const back = Array.filter(ticks, t => atFront(claws, t / HZ, {x: 0, z: distance}, 0))
		assert.equal(out.length, 12)
		assert.equal(back.length, 12)
		assert.equal((out[0] ?? 0) < (back[0] ?? 0), distance < 4)
		for (const yaw of [-3.1, 0, 2.7]) {
			const x = distance * exactSin(yaw + GAP)
			const z = distance * exactCos(yaw + GAP)
			assert.isFalse(Array.some(ticks, t => atFront(claws, t / HZ, {x, z}, yaw)))
		}
	}
})

it('warns of a ring until it is where he stands', () => {
	for (const move of [SENTINEL_MOVES.motions.breakwater, STALKER_MOVES.motions.close]) {
		for (const distance of [1.01, 2.24, 4.87, 6.99]) {
			const struck = Array.findFirst(Array.range(0, 240), t => atFront(move, t / HZ, {x: 0, z: distance}, 0))
			assert.closeTo(keeperContact(move, distance), Option.getOrThrow(struck) / HZ, 0.02)
		}
	}
})

it('steps back to stamp inside the fist and never stretches the step past the floor it can reach', () => {
	const stamp: Motion = SENTINEL_MOVES.motions.weight
	assert.isBelow(keeperStep(stamp, 1.3), 0)
	assert.equal(keeperStep(stamp, 18), 1)
	assert.equal(keeperStep(STALKER_MOVES.motions.crossing, 1.4), 1)
})
