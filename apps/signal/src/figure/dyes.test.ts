import {assert, describe, it} from '@effect/vitest'

import {Array, HashSet, Number, pipe} from 'effect'

import {cloak} from './dyes.ts'

import {FRIENDS} from '#rules/wire.ts'

describe('cloak dyes', () => {
	it('distinguishes every world seat, never tinting the local player or enemies', () => {
		const seats = Array.map(Array.range(1, FRIENDS), cloak)
		assert.strictEqual(
			HashSet.size(HashSet.fromIterable(Array.map(seats, dye => dye.colour * 2 ** 24 + dye.trim))),
			FRIENDS
		)
		assert.isTrue(
			pipe(
				seats,
				Array.drop(5),
				Array.every(dye => dye.colour !== dye.trim)
			)
		)
		assert.deepStrictEqual(cloak(0), {colour: 0, trim: 0})
		assert.deepStrictEqual(cloak(Number.increment(FRIENDS)), cloak(0))
	})
})
