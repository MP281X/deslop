// Where the feet of a worker go.
import {Number, Schema} from 'effect'

import type {Landmark} from './takes.ts'
import {fraction} from './vectors.ts'

import {lerp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const STEPS = {
	flee: {aside: 0.096, lifts: 0.237, recorded: 1.021, rolls: 1.014, starts: 0.259, supports: 0.328},
	push: {aside: 0.068, lifts: 0.084, recorded: 0.886, rolls: 0.682, starts: 0.101, supports: 0.617}
} as const
// Metres of one round of steps.
export const STRIDES = {flee: 2.616, push: 1.108} as const

export type Walk = typeof Walk.Type
export const Walk = Schema.Literals(['flee', 'push'])

type Foot = {readonly angle: number; readonly at: Vec3; readonly yaw: number}

export function standingFoot(side: number, wide: number, ahead: number) {
	return {angle: 0, at: [side * wide, 0.102, side * ahead], yaw: side * 0.246} satisfies Foot
}

// While it stands a foot goes back by exactly what its owner goes ahead, even on an uneven clock; toe and heel limit how it rolls.
export function movingFoot(gait: Walk, share: number, side: number, landmark: Landmark) {
	const step = STEPS[gait]
	const long = STRIDES[gait]
	const ankle = landmark(side > 0 ? 5 : 10)
	const toe = landmark(side > 0 ? 6 : 11)
	const phase = fraction(share + (side > 0 ? 0 : 0.5) + (gait === 'flee' ? 0.5 : 0))
	const u = (phase - step.supports) / (1 - step.supports)
	const lift = Math.sin(Math.PI * soft(u))
	const swing = step.starts - long * step.supports - long * (1 - step.supports) * u + long * soft(u)
	const flat = u > 0 ? lerp(swing, ankle[2] * step.recorded, 0.71 * lift) : step.starts - long * phase
	const roll = soft(phase, step.supports * 0.64, step.supports + 0.013) * (1 - soft(phase, step.supports + 0.06, 0.99))
	const recorded = Math.atan2(ankle[1] - toe[1], Number.max(0.001, toe[2] - ankle[2])) - 0.232
	const angle = step.rolls * roll + 0.291 * recorded * lift
	const sin = Math.sin(angle)
	const cos = Math.cos(angle)
	return {
		angle,
		at: [
			side * (0.121 + step.aside * 0.068) + 0.31 * (ankle[0] - side * 0.083) * lift,
			0.102 * cos + Number.max(0.212 * sin, -0.083 * sin) + lift * step.lifts,
			flat + 0.212 * (1 - cos) + 0.101 * sin
		],
		yaw: side * 0.081
	} satisfies Foot
}
