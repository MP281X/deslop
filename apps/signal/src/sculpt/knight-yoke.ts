// The yoke of cloth over the shoulders, in the space of the chest: one flared piece whose hem scoops over the top of each arm.
import {Array, Tuple} from 'effect'

import {BONE, KIND, Side, along, silk} from './knight-clay.ts'
import type {Clay} from './knight-clay.ts'
import {direction} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// From the middle of the chest around to the middle of the back.
const HEM = [
	[0, -69, 184],
	[47, -72, 188],
	[103, -80, 185],
	[158, -95, 179],
	[205, -124, 167],
	[247, -157, 152],
	[284, -132, 135],
	[319, -111, 114],
	[345, -93, 84],
	[364, -83, 46],
	[370, -80, 2],
	[365, -85, -42],
	[353, -96, -82],
	[332, -114, -112],
	[304, -137, -134],
	[264, -163, -147],
	[217, -137, -156],
	[176, -127, -161],
	[130, -139, -166],
	[73, -163, -174],
	[0, -194, -180]
] as const
const NECK = [
	[0, -25, 163],
	[45, -21, 156],
	[86, 1, 145],
	[111, 20, 131],
	[125, 29, 116],
	[131, 36, 101],
	[137, 41, 81],
	[142, 45, 63],
	[145, 47, 44],
	[146, 48, 22],
	[146, 48, 0],
	[144, 48, -23],
	[139, 47, -46],
	[129, 43, -66],
	[116, 40, -82],
	[101, 37, -96],
	[84, 32, -109],
	[68, 28, -117],
	[48, 25, -121],
	[24, 22, -125],
	[0, 28, -126]
] as const
// The folds across it: where from neck to hem, and how high.
const FOLDS = [
	[0, 0],
	[0.12, 3],
	[0.21, 5],
	[0.32, 2],
	[0.4, 6],
	[0.51, 3],
	[0.7, 7],
	[0.91, 3],
	[0.97, 1],
	[1, 0]
] as const
// The rolled collar: how wide, and how high above the neck.
const COLLAR = [
	[0.81, 2],
	[0.92, 17],
	[0.984, 14],
	[1.011, 7],
	[0.994, -4]
] as const
const DARK = [0, 0] as const

// A point of the cloth and which way it looks, around it by `u` and down it by `v`.
function lay(side: Side, u: number, v: number) {
	const flat = between(silk(NECK, u), along(HEM, u), v)
	const round = Math.sin(Math.PI * u)
	const ahead = Math.cos(Math.PI * u)
	const bow = Math.sin(Math.PI * v)
	const twist = Math.sin(2 * Math.PI * u)
	return {
		at: [
			(flat[0] + round * bow * (31 - 12 * round)) * side,
			flat[1] + (bow * (13 + 11 * round) + twist * bow * 1.6),
			flat[2] + (ahead * (bow * 14 + bow * 10 * round) + twist * 5 * bow)
		] satisfies Vec3,
		out: [side * round * (0.51 + 0.65 * v), 1.2 - 0.87 * v, ahead * (0.54 + 0.62 * v)] satisfies Vec3
	}
}

export function buildYoke(clay: Clay) {
	for (const side of Side.literals) {
		clay.sheet({
			bone: BONE.chest,
			columns: Array.range(0, 40),
			kind: KIND.cloth,
			paint: spot => {
				const laid = lay(side, spot.u, spot.row[0])
				return {
					at: add(laid.at, direction(laid.out), spot.row[1]),
					out: laid.out,
					uv: [1578 + spot.row[0] * 271, 920 + spot.u * 898]
				}
			},
			pen: 4.7,
			rows: FOLDS
		})
		// It curls back under each arm.
		clay.form({
			bone: BONE.chest,
			kind: KIND.cloth,
			paint: round => ({at: round.at, out: round.out, uv: [1186 + round.dx * 49, 138 + 32 * round.v + round.dx * 7]}),
			rows: [
				[-36, 39, 39, 19, side * 217],
				[-83, 87, 74, 16, side * 231],
				[-104, 78, 59, 16, side * 235],
				[-129, 62, 47, 19, side * 234],
				[-149, 3, 7, 23, side * 233]
			],
			sides: 10
		})
		clay.sheet({
			bone: BONE.chest,
			columns: Array.range(0, 24),
			kind: KIND.cloth,
			paint: spot => {
				const high = lay(side, spot.u, 0).at
				const round = Math.sin(Math.PI * spot.u)
				return {
					at: [high[0] * spot.row[0], high[1] + spot.row[1] + round * 5, high[2] * spot.row[0]],
					out: [side * round, 1 - spot.v * 1.52, Math.cos(Math.PI * spot.u)],
					uv: [1585 + spot.v * 79, 920 + 898 * spot.u]
				}
			},
			rows: COLLAR
		})
		// The torn edge and the lining from there up to the collar.
		clay.sheet({
			bone: BONE.chest,
			columns: Array.range(0, 20),
			kind: KIND.shadow,
			paint: spot => {
				const low = lay(side, spot.u, 1)
				const middle = lay(side, spot.u, 0.68)
				const high = lay(side, spot.u, 0)
				const [x, , z] = low.out
				return {
					at: Tuple.make(
						low.at,
						add(low.at, [x, 0.45, z], -6),
						add(low.at, [x, 0.28, z], -13),
						add(middle.at, middle.out, -23),
						add(high.at, high.out, -16)
					)[spot.row],
					out: [x, -0.9, z],
					uv: DARK
				}
			},
			rows: [0, 1, 2, 3, 4] as const
		})
		clay.sheet({
			bone: BONE.chest,
			columns: Array.range(0, 24),
			kind: KIND.shadow,
			paint: spot => ({
				at: add(between(lay(side, spot.u, 0).at, [0, 48, 0], spot.v), UP, 4 * Math.sin(Math.PI * spot.v)),
				out: [side * Math.sin(Math.PI * spot.u) * 0.27, 1, Math.cos(Math.PI * spot.u) * 0.32],
				uv: [1607 + 37 * spot.v, 931 + spot.u * 358]
			}),
			rows: Array.range(0, 3)
		})
	}
}
