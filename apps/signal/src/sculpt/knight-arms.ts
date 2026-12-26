// The cuffs and the two gauntlets, both closed around the leather of the handle.
import {Array, Number} from 'effect'

import {BONE, Clay, KIND, signPow} from './knight-clay.ts'
import type {Ring} from './knight-clay.ts'
import {frame} from './vectors.ts'

import {UP} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'

// Down the cuff: height, half its width and depth, its height on the sheet, how its pen tilts.
const CUFF = [
	[237, 61, 57, 416, 0],
	[242, 86, 82, 422, 0.7],
	[235, 93, 90, 414, 0],
	[204, 88, 85, 397, 0],
	[161, 79, 77, 372, 0],
	[153, 72, 71, 365, 0],
	[151, 57, 55, 367, -0.6],
	[161, 50, 45, 373, 0]
] as const
// The straps around the wrist: height, how far out, how wide.
const STRAPS = [
	[125, 50, 27],
	[82, 59, 25]
] as const
// How much shorter each finger reaches, from the little one up.
const FINGERS = [0, -1, 1, 6]

function buildCuff(clay: Clay, bone: number) {
	clay.form({
		bone,
		kind: KIND.black,
		pen: 1.9,
		rows: [
			[230, 0, 0],
			[214, 57, 54],
			[161, 56, 52],
			[108, 45, 43],
			[46, 45, 41],
			[30, 18, 17]
		],
		sides: 10
	})
	for (const half of [0, Math.PI]) {
		const turned = frame([0, 0, 0], half)
		clay.sheet({
			bone,
			columns: Array.range(0, 10),
			hard: 0.33,
			kind: KIND.stone,
			paint: spot => {
				const [y, wide, deep, page, tilt] = spot.row
				const angle = (spot.u - 0.5) * Math.PI
				const dx = signPow(Math.sin(angle), 0.79)
				const dz = signPow(Math.cos(angle), 0.79)
				const ridge = 1 - Math.abs(dx)
				return {
					at: turned(dx * wide, y + -dx * 7 + 4 * ridge, dz * deep + ridge * 4),
					out: turned(dx, tilt, dz),
					uv: [514 + dx * wide * 0.493, page - 4 * ridge - 2 * dx]
				}
			},
			pen: 5.8,
			rows: CUFF
		})
	}
	for (const strap of STRAPS) {
		const [high, out, wide] = strap
		clay.form({
			bone,
			hard: 0.23,
			kind: KIND.stone,
			paint: round => ({
				at: round.at,
				out: round.out,
				uv: [1346 + round.dx * 23, 344 - round.v * 10 + 4 * round.dx * round.dx]
			}),
			pen: 3.8,
			rows: [
				[high + wide * 0.5, 37, 35],
				[high + wide * 0.52, out - 6, out - 4],
				[high + wide * 0.29, out, out],
				[high - wide * 0.25, out - 2, out - 2],
				[high - wide * 0.49, out - 6, out - 8],
				[high - wide * 0.53, 36, 35]
			] satisfies readonly Ring[],
			sides: 14
		})
	}
}

// A right gauntlet: the index finger at the guard, the little one at the pommel, the thumb across them.
function buildFist(clay: Clay, bone: number) {
	clay.form({
		bone,
		kind: KIND.shadow,
		power: 0.79,
		rows: [
			[58, 28, 30],
			[48, 44, 43],
			[0, 48, 47],
			[-51, 47, 45],
			[-62, 32, 31]
		],
		sides: 10
	})
	clay.form({
		bone,
		hard: 0.45,
		kind: KIND.glove,
		paint: round => {
			const [x, y, z] = round.at
			const hollow = Math.abs(round.dx) * Number.max(0, 1 - Math.abs(y + 13) / 45) * 7
			return {at: [round.dx < 0 ? x - hollow : x, y, z], out: round.out, uv: [1952 + round.dz * 58, 1630 - y * 1.13]}
		},
		pen: 4,
		power: 0.7,
		rows: [
			[60, 9, 10, 0, -29],
			[56, 25, 36, -4, -34],
			[32, 34, 52, -4, -38],
			[-4, 39, 55, -5, -37],
			[-40, 38, 53, -7, -37],
			[-59, 29, 44, -4, -32],
			[-65, 3, 7, -4, -20]
		],
		sides: 12
	})
	Array.forEach(FINGERS, (short, index) => {
		const y = -49 + index * 31.7
		const reach = 47 - short
		clay.tube({
			axis: UP,
			bone,
			kind: KIND.glove,
			paint: round => [1874 + round.v * 153, 1448 + index * 28 + round.dz * 12.7],
			path: [
				[-46, y - 4, -28, 4],
				[-22, Number.decrement(y), -44, 17],
				[reach - 22, y, -46, 17.1],
				[Number.increment(reach), y, -33, 17],
				[reach + 7, y, -11, 16.9],
				[reach + 5, y, 16, 16.4],
				[reach - 11, y, 37, 16],
				[reach - 33, y, 43, 15.9],
				[-17, y, 39, 14],
				[-34, y, 22, 2]
			],
			pen: 3.8,
			stretch: 1.18
		})
	})
	clay.tube({
		axis: [0.7, 0.53, -0.42],
		bone,
		kind: KIND.glove,
		paint: round => [1944 + round.dx * 41, 1561 + round.v * 133],
		path: [
			[-71, -4, -7, 3],
			[-65, -25, 19, 25],
			[-52, -43, 37, 27],
			[-34, -53, 51, 25],
			[-12, -52, 60, 24],
			[7, -37, 60, 24],
			[13, -16, 56, 19],
			[8, -13, 48, 2]
		],
		pen: 3.9
	})
}

export function buildArms(clay: Clay) {
	forRange(0, 2, index => {
		buildCuff(clay, BONE.cuffs[index] ?? BONE.cuffs[0])
	})
	buildFist(clay, BONE.right)
	// The left one is its reflection.
	const left = new Clay()
	buildFist(left, BONE.left)
	clay.reflect(left)
}
