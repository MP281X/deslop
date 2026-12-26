// The great blow, the parry and its answer, being hit, and the knee.
import {Number} from 'effect'

import {clip} from './knight-gaits.ts'
import {CHEST, FEET, HEAD, PELVIS} from './knight-keys.ts'
import type {Keys} from './knight-keys.ts'
import type {Take} from './knight-takes.ts'

import {add} from '#hero/frames.ts'
import {FOOT, PART} from '#hero/row.ts'
import {between, soft} from '#rules/math.ts'

// Coiled over the right ear, through the chest of the foe, down to the ground.
export function heavyOf(take: Take) {
	const keys = clip(take, {count: 69, end: 162, face: 0, start: 71})
	keys.tune(
		[PELVIS.yaw, 1.57],
		[CHEST.yaw, 1.21],
		[HEAD.yaw, 0.51],
		[CHEST.lean, 1.31],
		[PELVIS.lean, 0.58, 0, CHEST.lean],
		[HEAD.lean, 0.64, 0.093, CHEST.lean],
		[PART.lead, 0, 0.052]
	)
	keys.pose(Number.increment(PART.hips), [
		[0, 0.948],
		[0.23, 0.754],
		[0.39, 0.848],
		[0.54, 0.91],
		[0.61, 0.844],
		[0.746, 0.63],
		[0.91, 0.67],
		[1, 0.772]
	])
	keys.pose(PART.hips + 2, [
		[0, 0],
		[0.273, -0.183],
		[0.55, 0.009],
		[0.742, 0.151],
		[1, 0.064]
	])
	keys.stand([-0.25, -0.375, -31], [0.249, 0.45, 9])
	const [right, left] = FEET
	keys.edit(
		left + FOOT.stands,
		(_value, row) => 1 - soft((keys.time(row) - 0.186) / 0.13) + soft((keys.time(row) - 0.469) / 0.12)
	)
	keys.edit(Number.increment(left), (value, row) => value + 0.131 * (1 - keys.read(row, left + FOOT.stands)))
	keys.edit(
		right + FOOT.stands,
		(_value, row) => 1 - soft((keys.time(row) - 0.421) / 0.121) + soft((keys.time(row) - 0.616) / 0.16)
	)
	keys.edit(Number.increment(right), (value, row) => value + 0.12 * (1 - keys.read(row, right + FOOT.stands)))
	keys.fence(
		[
			[0, -0.08, 1.073, 0.47, 0.136, 0.3, 0.92],
			[0.12, -0.291, 1.37, 0.328, -0.632, 0.716, 0.3],
			[0.25, -0.423, 1.58, 0.135, -0.716, 0.45, -0.566],
			[0.37, -0.379, 1.72, 0.079, -0.52, 0.252, -0.85],
			[0.445, -0.311, 1.903, 0.156, -0.37, 0.56, -0.75],
			[0.51, -0.16, 1.94, 0.39, -0.25, 0.95, -0.061],
			[0.566, -0.074, 1.613, 0.649, -0.12, 0.75, 0.66],
			[0.609, 0, 1.12, 0.741, 0, 0, 1],
			[0.689, 0.049, 0.716, 0.864, 0.08, -0.646, 0.77],
			[0.75, 0.064, 0.589, 0.893, 0.093, -0.545, 0.833],
			[0.862, 0.042, 0.624, 0.879, 0.11, -0.568, 0.816],
			[1, -0.013, 0.73, 0.752, 0.071, -0.431, 0.9]
		],
		0.083
	)
	return keys
}

// The answer to a parried blow.
export function counterOf(take: Take) {
	const keys = clip(take, {count: 50, end: 1677, face: 0, start: 1545})
	keys.stand()
	keys.tune(
		[Number.increment(PART.hips), 1, -0.143],
		[PELVIS.yaw, 0.91, 0.265 * 0.91],
		[CHEST.yaw, 0.94, 0.2 * 0.94],
		[CHEST.lean, 1, 0.4],
		[PELVIS.lean, 0.6, 0, CHEST.lean],
		[HEAD.lean, 1, 0.192],
		[HEAD.yaw, 0.28]
	)
	keys.pose(PART.hips + 2, [
		[0, -0.08],
		[0.24, -0.032],
		[0.46, 0.13],
		[1, 0.036]
	])
	keys.fence([
		// oxlint-disable-next-line oxc/approx-constant -- How high the fist is, in metres.
		[0, -0.414, 1.442, 0.219, -0.82, 0.38, -0.42],
		[0.18, -0.422, 1.29, 0.336, -0.94, 0.11, -0.37],
		[0.29, -0.23, 1.184, 0.522, -0.7, 0.06, 0.69],
		[0.37, 0, 1.12, 0.709, 0, 0, 1],
		[0.5, 0.359, 1.17, 0.476, 0.94, 0.18, 0.27],
		[0.67, 0.451, 1.245, 0.169, 0.84, 0.17, -0.55],
		[1, 0.241, 1.271, 0.411, 0.61, 0.41, 0.68]
	])
	return keys
}

export function parryOf(take: Take) {
	const keys = clip(take, {count: 32, end: 1057, face: 0, start: 981})
	keys.stand()
	keys.tune(
		[Number.increment(PART.hips), 1, -0.084],
		[CHEST.lean, 0.45, 0.126],
		[PELVIS.lean, 0.49],
		[HEAD.yaw, 0.3],
		[HEAD.lean, 0.3]
	)
	keys.fence(
		[
			[0, -0.058, 1.096, 0.496, 0.13, 0.61, 0.79],
			[0.16, -0.185, 1.558, 0.465, 0.49, -0.605, 0.525],
			[0.47, -0.21, 1.592, 0.454, 0.48, -0.53, 0.61],
			[0.72, -0.173, 1.541, 0.477, 0.581, -0.41, 0.7],
			[1, -0.11, 1.21, 0.493, 0.26, 0.18, 0.92]
		],
		0.082
	)
	return keys
}

// A stumble played backwards: the head goes first, the shoulders follow and end as low as `lean` says.
export function crushOf(take: Take, lean = 0.61) {
	const keys = clip(take, {count: 33, end: 9, face: -20, start: 93})
	keys.tune([HEAD.yaw, 0.66], [CHEST.yaw, 1, -0.25], [CHEST.roll, 1, -0.24], [Number.increment(PART.hips), 1, -0.065])
	keys.stand()
	const [right] = FEET
	keys.edit(
		right + FOOT.stands,
		(_value, row) => 1 - soft((keys.time(row) - 0.219) / 0.154) + soft((keys.time(row) - 0.482) / 0.178)
	)
	keys.edit(Number.increment(right), (value, row) => value + 0.132 * (1 - keys.read(row, right + FOOT.stands)))
	keys.edit(right + 2, (value, row) => value - 0.16 * soft(keys.time(row) / 0.66))
	keys.pose(
		CHEST.lean,
		[
			[0, 0.11],
			[0.16, -0.36],
			[0.36, -0.19],
			[0.642, 0.376],
			[1, lean]
		],
		0.78
	)
	keys.pose(
		HEAD.lean,
		[
			[0, 0.04],
			[0.22, -0.428],
			[0.64, 0.512],
			[1, 0.424]
		],
		0.77
	)
	keys.pose(PART.hips + 2, [
		[0, 0],
		[0.291, -0.166],
		[0.58, -0.125],
		[1, -0.093]
	])
	keys.fence([
		[0, -0.085, 1.074, 0.44, 0.17, 0.29, 0.95],
		[0.26, -0.357, 1.258, 0.303, -0.68, 0.51, 0.493],
		[0.58, -0.391, 0.927, 0.297, -0.817, -0.168, 0.582],
		[1, -0.245, 0.635, 0.48, -0.39, -0.359, 0.798]
	])
	return keys
}

// A lighter hit stays closer to the guard.
export function hurtOf(take: Take, guard: Keys) {
	const keys: Keys = crushOf(take, 0.234)
	keys.toward(guard, 0.327)
	keys.tune([Number.increment(PART.hand), 1, 0.48])
	return keys
}

// Down on one knee, the point of the sword on the ground.
export function kneelOf(take: Take) {
	const keys = clip(take, {count: 53, end: 231, face: 180, start: 20})
	keys.tune(
		[Number.increment(PART.hips), 1, 0.012],
		[CHEST.yaw, 0.4],
		[PELVIS.yaw, 0.45],
		[CHEST.lean, 0.65],
		[PELVIS.lean, 0.35],
		[CHEST.roll, 0.45],
		[HEAD.yaw, 0.18],
		[HEAD.lean, 0.73, 0, CHEST.lean]
	)
	keys.stand([-0.221, -0.35, -8], [0.23, 0.308, 7])
	const [right] = FEET
	keys.edit(right + FOOT.pitch, (_value, row) => 1.39 * soft((keys.time(row) - 0.16) / 0.34))
	keys.place(right + FOOT.knee, (at, row) => between(at, [-0.22, -0.46, 0.073], soft(keys.time(row) / 0.59)))
	keys.place(right, (at, row) => {
		const time = keys.time(row)
		return add(at, [-0.046 * soft(time / 0.62), 0.062 * soft(time / 0.38), -0.062 * soft(time / 0.59)])
	})
	keys.fence(
		[
			[0, -0.25, 0.914, 0.435, -0.77, 0.221, 0.64],
			[0.235, -0.138, 1.274, 0.522, -0.5, -0.603, 0.47],
			[0.47, -0.058, 1.11, 0.602, -0.204, -0.936, 0.25],
			[0.71, 0, 0.953, 0.595, 0, -1, 0],
			[1, 0, 0.953, 0.595, 0, -1, 0]
		],
		0.034
	)
	return keys
}
