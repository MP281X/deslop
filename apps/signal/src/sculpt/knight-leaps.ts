// The knight in the air, landing and dodging. The rules move the body, so the height of the performer is taken out.
import {Number} from 'effect'

import {clip} from './knight-gaits.ts'
import {CHEST, FEET, HEAD, PELVIS} from './knight-keys.ts'
import type {Keys} from './knight-keys.ts'
import type {Take} from './knight-takes.ts'

import {FOOT, PART} from '#hero/row.ts'
import {clamp} from '#rules/math.ts'

// Holds the hips at one height, with the feet around them and never so low that they stand.
function hang(keys: Keys, high: number, low: number) {
	for (const foot of FEET) {
		keys.edit(Number.increment(foot), (value, row) =>
			Number.max(low, value - (keys.read(row, Number.increment(PART.hips)) - high))
		)
		keys.tune([foot + FOOT.stands, 0])
	}
	keys.tune([Number.increment(PART.hips), 0, high])
}

export function jumpOf(take: Take) {
	const keys = clip(take, {count: 40, end: 134, face: -164, start: 57})
	hang(keys, 0.91, 0.135)
	keys.tune(
		[CHEST.lean, 1, 0.26],
		[PELVIS.lean, 1, 0.117],
		[CHEST.yaw, 1, -0.192],
		[HEAD.lean, 1, 0.084],
		[PART.free, 1, 0.06],
		[PART.free + 2, 1, 0.15],
		[PART.lead, 0, 0.071]
	)
	keys.fence(
		[
			[0, -0.35, 1.27, 0.39, -0.74, 0.32, -0.64],
			[0.32, -0.54, 0.99, 0.1, -0.68, -0.08, -0.78],
			[0.58, -0.592, 0.906, -0.06, -0.48, -0.22, -0.92],
			[1, -0.49, 1.013, 0.16, -0.74, -0.31, -0.62]
		],
		0.22
	)
	keys.tune([PART.two, 0])
	return keys
}

export function fallOf(take: Take) {
	const keys = clip(take, {count: 36, end: 299, face: 80, start: 241})
	hang(keys, 0.967, 0.14)
	keys.tune([PART.free, 1, 0.034], [CHEST.lean, 1, 0.21], [HEAD.yaw, 0.57], [HEAD.lean, 1, 0.3], [PART.lead, 0, 0.068])
	keys.fence(
		[
			[0, -0.56, 0.978, 0.077, -0.63, -0.44, -0.65],
			[0.53, -0.695, 1.356, 0.052, -0.79, -0.56, -0.39],
			[1, -0.616, 1.62, 0.166, -0.86, -0.4, -0.23]
		],
		0.29
	)
	keys.tune([PART.two, 0])
	return keys
}

function settle(keys: Keys, lean: number) {
	keys.tune([Number.increment(PART.hips), 1, 0.046], [CHEST.yaw, 0.78], [HEAD.yaw, 0.31])
	keys.edit(HEAD.lean, (value, row) => value + keys.read(row, CHEST.lean) * 0.23)
	keys.tune([CHEST.lean, 1, lean], [PELVIS.lean, 0.58, 0, CHEST.lean], [PART.free, 1, 0.128], [PART.free + 2, 1, 0.27])
	keys.stand([-0.245, 0.32, -10], [0.24, -0.331, 29])
}

export function landOf(take: Take) {
	const keys = clip(take, {count: 29, end: 128, face: 31, start: 95})
	settle(keys, 0.41)
	keys.fence(
		[
			[0, -0.54, 1.187, 0.228, -0.72, 0.1, -0.69],
			[0.46, -0.62, 0.798, 0.391, -0.47, -0.262, -0.766],
			[1, -0.504, 1.21, 0.49, -0.718, 0.043, -0.79]
		],
		0.14
	)
	keys.tune([PART.two, 0])
	return keys
}

// Out of a long fall.
export function crashOf(take: Take) {
	const keys = clip(take, {count: 29, end: 359, face: 80, start: 299})
	settle(keys, 0.15)
	keys.fence(
		[
			[0, -0.54, 1.187, 0.228, -0.72, 0.1, -0.69],
			[0.46, -0.62, 0.466, 0.391, -0.47, -0.262, -0.766],
			// oxlint-disable-next-line oxc/approx-constant -- How high the fist is, in metres.
			[1, -0.504, 0.693, 0.49, -0.718, 0.043, -0.79]
		],
		0.14
	)
	keys.tune([PART.two, 0])
	return keys
}

// A real leap, not a run played faster: low, with both feet off the floor.
function leap(keys: Keys) {
	const before = keys.column(Number.increment(PART.hips))
	keys.pose(Number.increment(PART.hips), [
		[0, 0.902],
		[0.28, 0.679],
		[0.58, 0.764],
		[0.835, 0.65],
		[1, 0.81]
	])
	for (const foot of FEET) {
		keys.edit(Number.increment(foot), (value, row) =>
			clamp(value + keys.read(row, Number.increment(PART.hips)) - (before[row] ?? 0) + 0.136, 0.142, 0.54)
		)
		keys.tune([foot + FOOT.stands, 0], [foot + FOOT.yaw, 0.56])
	}
	keys.tune(
		[CHEST.lean, 1, 0.38],
		[PELVIS.lean, 0.69, 0, CHEST.lean],
		[HEAD.yaw, 0.55],
		[HEAD.lean, 0.41, 0, CHEST.lean]
	)
}

function guardLeap(keys: Keys) {
	keys.fence([
		[0, -0.04, 1.051, 0.473, 0.16, 0.33, 0.94],
		[0.43, -0.15, 0.85, 0.474, 0.62, 0.2, 0.79],
		[0.78, -0.13, 0.91, 0.431, 0.41, 0.32, 0.88],
		[1, -0.12, 0.99, 0.464, 0.14, 0.33, 0.96]
	])
}

export function sideDashOf(take: Take) {
	const keys = clip(take, {count: 29, end: 311, face: 180, start: 131})
	leap(keys)
	keys.tune([CHEST.roll, 1, 0.43], [PELVIS.roll, 1, 0.196], [CHEST.lean, 1, -0.13])
	guardLeap(keys)
	return keys
}

export function retreatOf(take: Take) {
	const keys = clip(take, {count: 29, end: 228, face: -90, start: 140})
	leap(keys)
	keys.tune([CHEST.lean, 1, -0.35], [CHEST.roll, 1, -0.2])
	guardLeap(keys)
	return keys
}

export function dashOf(take: Take) {
	const keys = clip(take, {count: 29, end: 134, face: -164, start: 53})
	leap(keys)
	keys.tune(
		[CHEST.yaw, 1, -0.65],
		[CHEST.lean, 1, 0.34],
		[PART.lead, 0, 0.07],
		[Number.increment(FEET[1]), 1, 0.062],
		[FEET[1] + 2, 1, -0.61],
		[PART.free + 2, 1, 0.284]
	)
	keys.fence([
		[0, -0.31, 1, 0.4, -0.67, -0.14, 0.73],
		[0.32, -0.524, 0.664, 0.04, -0.83, -0.23, -0.52],
		[0.71, -0.54, 0.63, -0.137, -0.49, -0.23, -0.92],
		[1, -0.46, 0.859, 0.234, -0.93, -0.117, 0.3]
	])
	keys.tune([PART.two, 0])
	return keys
}
