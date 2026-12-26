// The greatsword, along the upright of the fist that leads it.
import {Array, Number} from 'effect'

import {BONE, KIND, Side, signPow} from './knight-clay.ts'
import type {Clay, Ring} from './knight-clay.ts'
import {OUT, TAU, direction} from './vectors.ts'

import {add, cross} from '#hero/frames.ts'
import {clamp} from '#rules/math.ts'

// Down the blade: height and half its width.
const BLADE = [
	[-111, 58],
	[-138, 65],
	[-223, 65],
	[-357, 64],
	[-366, 61],
	[-377, 64],
	[-591, 63],
	[-735, 60],
	[-744, 57],
	[-760, 61],
	[-932, 58],
	[-1057, 15],
	[-1100, 0.38]
] as const
// Across it: how far out, and how thick there.
const BEVEL = [
	[-1, 0],
	[-0.96, 5],
	[-0.63, 12],
	[-0.52, 14],
	[0.4, 13],
	[0.73, 11],
	[0.96, 6],
	[1, 0]
] as const
// The pommel from its middle to its rim: how far out, and how thick there.
const POMMEL = [
	[0, 37],
	[34, 36],
	[43, 31],
	[49, 23],
	[50, 15],
	[50, 0]
] as const
// One arm of the guard, scrolled at its end: where it goes, and how thick it is there.
const GUARD = [
	[0, -113, 19],
	[38, -114, 18],
	[82, -114, 18],
	[102, -120, 19],
	[112, -132, 18],
	[112, -149, 17],
	[104, -160, 15],
	[93, -163, 13],
	[86, -162, 10],
	[83, -155, 0.21]
] as const

function buildHandle(clay: Clay) {
	clay.form({
		bone: BONE.right,
		kind: KIND.glove,
		paint: round => ({
			at: round.at,
			out: round.out,
			uv: [84 + 69 * clamp((round.at[1] + 116) / 275), 800 + round.dx * 13]
		}),
		pen: 2.1,
		rows: [
			[221, 7, 7],
			[202, 22, 22],
			[185, 24, 24],
			[-94, 24, 24],
			[-123, 27, 27]
		],
		sides: 14
	})
	for (const high of [-88, -49, -10, 29, 68, 107, 146, 185]) {
		clay.form({
			bone: BONE.right,
			kind: KIND.shadow,
			paint: round => ({at: round.at, out: round.out, uv: [89 + round.dx * 9, 797]}),
			pen: 1.1,
			rows: [
				[high + 4, 25, 25],
				[high + 3, 26, 26],
				[high - 3, 26, 26],
				[high - 5, 25, 25]
			] satisfies readonly Ring[],
			sides: 12
		})
	}
}

export function buildSword(clay: Clay) {
	for (const side of Side.literals) {
		clay.sheet({
			bone: BONE.right,
			columns: BEVEL,
			hard: 0.55,
			kind: KIND.steel,
			paint: spot => {
				const [y, wide] = spot.row
				const [out, thick] = spot.column
				return {
					at: [out * wide, y, side * thick * Number.min(1, wide / 51)],
					out: [out * 0.95, spot.v === 1 ? -1 : 0, side * (1 - Math.abs(out))],
					uv: [189 + 448 * clamp((-y - 125) / 975), 800.3 + out * Number.min(23.8, wide * 0.41)]
				}
			},
			pen: 5.45,
			rows: BLADE
		})
	}
	buildHandle(clay)
	for (const side of Side.literals) {
		clay.sheet({
			bone: BONE.right,
			columns: Array.range(0, 20),
			isLoop: true,
			kind: KIND.bronze,
			paint: spot => {
				const x = spot.row[0] * Math.sin(spot.u * TAU)
				const y = spot.row[0] * Math.cos(spot.u * TAU)
				return {
					at: [x * 0.79, 228 + 0.79 * y, spot.row[1] * side * 0.86],
					out: [x, y, spot.row[1] * side],
					uv: [1341 + x * 1.21, 805 - y * 1.22]
				}
			},
			pen: 4,
			rows: POMMEL
		})
	}
	for (const side of Side.literals) {
		clay.sheet({
			bone: BONE.right,
			columns: Array.range(0, 12),
			hard: 0.18,
			isLoop: true,
			kind: KIND.bronze,
			paint: spot => {
				const [atX, atY, thick] = spot.row
				const before = GUARD[Number.max(0, Number.decrement(spot.j))] ?? spot.row
				const after = GUARD[Number.min(Number.decrement(GUARD.length), Number.increment(spot.j))] ?? spot.row
				const axis = direction(cross(OUT, add([after[0], after[1], 0], [before[0], before[1], 0], -1)))
				const over = signPow(Math.sin(spot.u * TAU), 0.72)
				const z = signPow(Math.cos(spot.u * TAU), 0.78)
				const x = atX + axis[0] * over * thick
				const y = atY + axis[1] * over * thick
				return {
					at: [side * x, y, z * thick * 1.46],
					out: [side * over * axis[0], over * axis[1], z],
					uv: [1595 + side * x * 1.14, 780 - (y + 113) * 1.04]
				}
			},
			pen: 4.6,
			rows: GUARD
		})
	}
}
