// Where a gardener works: a bench with two trays of lemons, and a rake against the wall.
import {Array, Number} from 'effect'

import {COLD, KIND, hex} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {frame} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const LEMON_LOW = hex(0xe5_a2_15)
const LEMON_TOP = hex(0xff_db_46)

export function gardener(bed: Bed, at: Vec3, yaw: number, dress: number) {
	const spot = frame(at, yaw)
	const bench = spot(0, 0, 0.62)
	bed.guard(bench[0], bench[2], 1.14, 0.49, yaw)
	bed.box(spot(0, 0.775, 0.646), [1.14, 0.113, 0.468], {angle: yaw, kind: KIND.timber, pigment: [0.67, 0.66, 0.68]})
	for (const side of [-1, 1]) {
		for (const end of [-1, 1]) {
			bed.box(spot(0.47 * side, 0.355, 0.645 + 0.166 * end), [0.057, 0.72, 0.061], {
				angle: yaw,
				kind: KIND.timber,
				pigment: COLD
			})
		}
	}
	for (const side of [-1, 1]) {
		bed.box(spot(side * 0.276, 0.856, 0.646), [0.51, 0.086, 0.403], {angle: yaw, kind: KIND.timber})
		forRange(0, side < 0 ? 5 : 3, index => {
			const x = side * 0.276 + 0.124 * Number.decrement(index % 3)
			const z = 0.571 + 0.155 * (index % 2)
			const middle = spot(x, 0.954, z)
			bed.drum(spot(x, 0.895, z), middle, {end: 0.068, kind: KIND.plain, pigment: LEMON_LOW, radius: 0.036, sides: 7})
			bed.drum(middle, spot(x, 0.996, z), {end: 0.022, kind: KIND.plain, pigment: LEMON_TOP, radius: 0.068, sides: 7})
		})
	}
	bed.guard(at[0], at[2], 0.49, 0.5)
	return {at: [at[0], at[1] + 0.015, at[2]], dress, kind: 'idle', phase: bed.dice.roll(), yaw}
}

export function rake(bed: Bed, at: Vec3, angle: number) {
	const spot = frame(at, angle)
	bed.drum(spot(0, 0.081, 0.418), spot(0.21, 1.71), {
		end: 0.026,
		kind: KIND.timber,
		pigment: [0.74, 0.81, 0.82],
		radius: 0.029,
		sides: 7
	})
	bed.plank(spot(-0.23, 0.107, 0.416), spot(0.23, 0.107, 0.416), {
		height: 0.045,
		kind: KIND.plain,
		pigment: hex(0x44_40_4a),
		width: 0.051
	})
	Array.forEach(Array.range(0, 6), index => {
		const x = -0.21 + index * 0.07
		bed.plank(spot(x, 0.094, 0.413), spot(x, 0.015, 0.475), {
			height: 0.025,
			kind: KIND.plain,
			pigment: hex(0x30_2d_33),
			width: 0.019
		})
	})
}
