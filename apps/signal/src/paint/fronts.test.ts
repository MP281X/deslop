import {assert, it} from '@effect/vitest'

import {Array, pipe} from 'effect'

import {spanOf, struckBy} from './fronts.ts'

import {atFront} from '#rules/keeper-strikes.ts'
import type {Motion} from '#rules/motion.ts'
import {SENTINEL_MOVES, STALKER_MOVES} from '#rules/motions-keepers.ts'

const MOVES: readonly Motion[] = [SENTINEL_MOVES.motions.breakwater, STALKER_MOVES.motions.close]

it('paints the ground that is struck, all of it and nothing else', () => {
	const cases = pipe(
		MOVES,
		Array.cartesian(Array.range(0, 60)),
		Array.cartesian(Array.cartesian([0.13, 1.87, 3.33, 5.21, 6.93, 7.77], Array.range(0, 23)))
	)
	for (const one of cases) {
		const [move, nth] = one[0]
		const [far, turn] = one[1]
		const time = move.touch + 0.003 + (nth / 60) * (move.bite[1] - move.touch - 0.006)
		const struck = struckBy(move, time)
		for (const yaw of [-2.9, 0.4]) {
			const span = spanOf(struck.way, yaw)
			const angle = span.from + 0.013 + (turn / 24) * 2 * Math.PI
			const isPainted = far > struck.inner && far < struck.outer && angle < span.to
			assert.strictEqual(isPainted, atFront(move, time, {x: Math.sin(angle) * far, z: Math.cos(angle) * far}, yaw))
		}
	}
})
