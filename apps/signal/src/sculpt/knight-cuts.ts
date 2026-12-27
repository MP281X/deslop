// The three light cuts: wind up, pass the weight through the hit, carry on, gather. Their time is in milliseconds, and each hits at 196.
import {Array, Number} from 'effect'

import {CHEST, DEGREE, FEET, HEAD, PELVIS} from './knight-keys.ts'
import type {Keys} from './knight-keys.ts'
import {evenly, through} from './knight-lines.ts'
import type {Points} from './knight-lines.ts'
import {perform} from './knight-performer.ts'
import type {Take} from './knight-takes.ts'

import {PART} from '#hero/row.ts'
import {soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const LAST = 590

type Cut = {
	// How far ahead of the hips each boot is, the right one first.
	readonly ahead: readonly [number, number]
	readonly edge: number
	// Which frame of the recording is seen when.
	readonly frames: Points
	// The blade goes over the top, where its two angles jump: its way is drawn instead of them.
	readonly isOver: boolean
	// The fist, and the yaw and pitch of the blade in degrees.
	readonly path: Points
	// How far the shoulders roll while winding up and while carrying on.
	readonly roll: readonly [number, number]
}

function wayOf(yaw: number, pitch: number) {
	const [az, el] = [yaw * DEGREE, pitch * DEGREE]
	return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)] satisfies Vec3
}

function begin(take: Take, cut: Cut) {
	const keys = perform({face: 0, frames: cut.frames, take, times: evenly(60, LAST)})
	keys.stand()
	keys.tune([PART.hips, 0.69], [PART.hips + 2, 0])
	keys.sway(PART.hips, [
		[0, 0],
		[82, -0.067],
		[196, 0.044],
		[283, 0.083],
		[490, 0.033],
		[LAST, 0.003]
	])
	keys.sway(Number.increment(PART.hips), [
		[0, 0],
		[108, -0.052],
		[180, -0.007],
		[232, -0.014],
		[340, -0.04],
		[LAST, -0.024]
	])
	keys.sway(PART.hips + 2, [
		[0, -0.01],
		[86, -0.096],
		[166, -0.044],
		[216, 0.045],
		[298, 0.112],
		[387, 0.091],
		[LAST, -0.034]
	])
	return keys
}

function finish(keys: Keys, cut: Cut) {
	keys.tune(
		[PELVIS.lean, 0.6, 0, CHEST.lean],
		[HEAD.yaw, 0.3],
		[HEAD.lean, 0.58, 0.013, CHEST.lean],
		[PART.lead, 0, 0.058],
		[CHEST.roll, 0.7],
		[PART.carry, 0]
	)
	keys.sway(CHEST.roll, [
		[0, 0],
		[103, cut.roll[0]],
		[196, 0],
		[289, cut.roll[1]],
		[LAST, 0]
	])
	const fist = through(cut.path)
	keys.tremble(0.079, row => [fist(keys.time(row)), fist(keys.time(row), 1), fist(keys.time(row), 2)])
	if (cut.isOver) {
		const way = through(
			Array.map(cut.path, row => [row[0], ...wayOf(row[4] ?? 0, row[5] ?? 0)] as const),
			{isSmooth: true}
		)
		keys.aim((_at, row) => [way(keys.time(row)), way(keys.time(row), 1), way(keys.time(row), 2)])
	} else {
		keys.place(PART.blade, (_at, row) => wayOf(fist(keys.time(row), 3), fist(keys.time(row), 4)))
	}
	keys.edit(PART.edge, (_value, row) => cut.edge * soft(keys.time(row) / 117) * soft((LAST - keys.time(row)) / 163))
	const [right, left] = cut.ahead
	keys.step(FEET[0], [
		[0, -0.228, 0.125, right, -39, 0, 1],
		[100, -0.228, 0.125, right, -39, 0, 1],
		[208, -0.268, 0.2, right - 0.06, -39, 27, 0],
		[326, -0.228, 0.125, right, -39, 0, 1],
		[LAST, -0.228, 0.125, right, -39, 0, 1]
	])
	keys.step(FEET[1], [
		[0, 0.228, 0.125, left, 16, 0, 1],
		[40, 0.228, 0.125, left, 16, 0, 1],
		[104, 0.268, 0.224, left - 0.06, 16, -11, 0],
		[181, 0.228, 0.125, left, 16, 0, 1],
		[LAST, 0.228, 0.125, left, 16, 0, 1]
	])
	return keys
}

// From the right hip up to the left shoulder.
export function risingOf(take: Take) {
	const cut = {
		ahead: [-0.25, 0.36],
		edge: 0.82,
		frames: [
			[0, 1794],
			[87, 1821],
			[150, 1856],
			[196, 1876],
			[230, 1895],
			[330, 1926],
			[LAST, 1954]
		],
		isOver: false,
		path: [
			[0, -0.05, 1.09, 0.49, 9, 20],
			[70, -0.34, 0.953, 0.342, -60, 1],
			[116, -0.42, 0.854, 0.312, -95, -19],
			[151, -0.32, 0.862, 0.479, -81, -24],
			[178, -0.145, 0.964, 0.61, -39, -18],
			[196, 0.005, 1.12, 0.655, 0, 0],
			[215, 0.184, 1.31, 0.66, 31, 24],
			[259, 0.393, 1.51, 0.49, 68, 40],
			[322, 0.421, 1.604, 0.29, 107, 48],
			[418, 0.406, 1.54, 0.281, 125, 43],
			[510, 0.34, 1.44, 0.36, 98, 45],
			[LAST, 0.295, 1.396, 0.38, 68, 42]
		],
		roll: [0.16, -0.17]
	} satisfies Cut
	const keys = begin(take, cut)
	keys.tune(
		[PELVIS.yaw, 0.63, 0.36 * 0.63 + 0.2],
		[CHEST.yaw, 0.79, 0.38 * 0.79 + 0.18],
		[CHEST.lean, 0.62, 0.093],
		[Number.increment(PART.hips), 1, 0.004]
	)
	return finish(keys, cut)
}

// Back the way it came.
export function returningOf(take: Take) {
	const cut = {
		ahead: [-0.3, 0.28],
		edge: -1.31,
		frames: [
			[0, 1385],
			[100, 1414],
			[196, 1448],
			[277, 1483],
			[380, 1517],
			[LAST, 1568]
		],
		isOver: false,
		path: [
			[0, 0.29, 1.4, 0.38, 68, 42],
			[86, 0.419, 1.47, 0.266, 126, 24],
			[125, 0.43, 1.407, 0.31, 111, 12],
			[160, 0.27, 1.302, 0.516, 74, 6],
			[183, 0.116, 1.21, 0.635, 29, 1],
			[196, 0, 1.12, 0.652, 0, 0],
			[215, -0.16, 1.093, 0.623, -38, -2],
			[262, -0.416, 1.043, 0.39, -101, -5],
			[330, -0.454, 1.065, 0.233, -130, -4],
			[413, -0.429, 1.129, 0.238, -124, 1],
			[520, -0.34, 1.246, 0.331, -94, 14],
			[LAST, -0.32, 1.34, 0.343, -70, 24]
		],
		roll: [-0.16, 0.145]
	} satisfies Cut
	const keys = begin(take, cut)
	keys.tune(
		[PELVIS.yaw, 0.56, 0.25 * 0.56],
		[CHEST.yaw, 0.7, 0.345 * 0.7],
		[CHEST.lean, 0.42, 0.244],
		[Number.increment(PART.hips), 1, -0.092]
	)
	return finish(keys, cut)
}

// Over the head and down, out of a recording of someone chopping wood.
export function choppingOf(take: Take) {
	const cut = {
		ahead: [-0.31, 0.433],
		edge: 0,
		frames: [
			[0, 72],
			[90, 103],
			[160, 117],
			[196, 125],
			[247, 135],
			[420, 158],
			[LAST, 195]
		],
		isOver: true,
		path: [
			[0, -0.32, 1.34, 0.343, -70, 24],
			[60, -0.34, 1.63, 0.297, -94, 52],
			[105, -0.229, 1.905, 0.186, -145, 63],
			[135, -0.145, 1.93, 0.273, -146, 81],
			[163, -0.071, 1.728, 0.533, -12, 56],
			[183, -0.033, 1.374, 0.669, -4, 23],
			// oxlint-disable-next-line oxc/approx-constant -- How far ahead the fist is, in metres.
			[196, 0, 1.12, 0.707, 0, 0],
			[214, 0.036, 0.869, 0.746, 4, -21],
			[247, 0.105, 0.695, 0.765, 10, -39],
			[290, 0.118, 0.673, 0.767, 12, -38],
			[411, 0.116, 0.676, 0.747, 14, -37],
			[510, 0.053, 0.792, 0.651, 12, -31],
			[LAST, -0.036, 0.956, 0.535, 5, -12]
		],
		roll: [0.135, -0.1]
	} satisfies Cut
	const keys = begin(take, cut)
	keys.tune([PELVIS.yaw, 1.68, 0.17], [CHEST.yaw, 1.13], [CHEST.lean, 1.2])
	keys.sway(Number.increment(PART.hips), [
		[0, -0.1],
		[115, -0.04],
		[196, -0.132],
		[272, -0.254],
		[420, -0.21],
		[LAST, -0.105]
	])
	return finish(keys, cut)
}
