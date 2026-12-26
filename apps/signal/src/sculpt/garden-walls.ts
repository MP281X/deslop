// What was built in the garden: doors, walls, houses and arches.
import {Number, Schema} from 'effect'

import {COLD, CREAM, KIND, WHITE} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {pot} from './garden-plants.ts'
import {frame, scaled} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const HOUSE_DEPTH = 4.3

export function door(bed: Bed, at: Vec3, angle: number) {
	const spot = frame(at, angle)
	const wide = 0.921
	bed.face([spot(-wide, 2.77, 0.018), spot(wide, 2.77, 0.018), spot(wide, -0.04, 0.018), spot(-wide, -0.04, 0.018)], {
		kind: KIND.door,
		pigment: CREAM
	})
	for (const side of [-1, 1]) {
		bed.box(spot(side * 0.899, 1.31, 0.08), [0.158, 2.65, 0.24], {angle, pigment: CREAM})
	}
	bed.box(spot(0, 2.72, 0.1), [2.12, 0.23, 0.31], {angle, kind: KIND.pale, pigment: CREAM})
	for (const side of [-1, 0, 1]) {
		const top = spot(side * 0.96, 2.95 + 0.13 * bed.dice.roll(), 0.06)
		bed.leaves(top, 2.56, 1.95 + bed.dice.roll(), {
			angle,
			kind: side === 0 ? KIND.canopy : KIND.vine,
			pigment: side < 0 ? WHITE : CREAM
		})
	}
}

export type Rim = typeof Rim.Type
export const Rim = Schema.Literals(['low', 'red', 'wall'])

// A garden wall from one point to another, on the level of the first.
export function border(bed: Bed, from: Vec3, to: readonly [number, number], kind: Rim = 'wall') {
	const long = Math.hypot(to[0] - from[0], to[1] - from[2])
	const angle = Math.atan2(from[2] - to[1], to[0] - from[0])
	const spot = frame(from, angle)
	const count = Math.ceil(long / 2.54)
	const step = long / count
	const isRed = kind === 'red'
	// Whoever walks along it meets the full width of its coping.
	bed.guard((to[0] + from[0]) / 2, (to[1] + from[2]) / 2, long + 0.05, 0.496, angle)
	const plain = kind === 'low' ? 0.31 : 0.74
	forRange(0, count, index => {
		const height = isRed ? 0.29 + bed.dice.roll() * 0.23 : plain
		bed.box(spot(step * (index + 0.5), -0.258), [step + 0.007, 2 * height + 0.51, 0.387], {
			angle,
			kind: isRed ? KIND.bleed : KIND.moss,
			top: KIND.pale
		})
		bed.box(spot(step * (index + 0.5), height), [step + 0.014, 0.119, 0.496], {
			angle,
			kind: isRed ? KIND.step : KIND.pale,
			pigment: CREAM
		})
		if (isRed) {
			bed.leaves(spot(step * (index + 0.46), height + 0.21, 0.018), step * 1.41, 0.84 + bed.dice.roll() * 0.75, {
				angle,
				bend: 0.07,
				kind: KIND.rose
			})
			const next = Number.increment(index)
			bed.face(
				[
					spot(index * step, height, -0.27),
					spot(next * step, height, -0.27),
					spot(next * step, -5, -0.27),
					spot(index * step, -5, -0.27)
				],
				{kind: KIND.bleed}
			)
		} else if (index % 3 === 0) {
			bed.box(spot(step * index, height + 0.23), [0.46, 0.63, 0.46], {angle})
			bed.box(spot(step * index, height + 0.59), [0.54, 0.12, 0.559], {angle, kind: KIND.pale})
			bed.leaves(spot(step * index, height + 0.07, 0.11), 1.26, 0.96, {angle, bend: 0.05, kind: KIND.lily})
		} else if (bed.dice.roll() < 0.53) {
			bed.leaves(spot(step * (index + 0.51), height - 0.05, 0.14), step * 1.28, 1.12, {
				angle,
				bend: 0.06,
				kind: KIND.vine
			})
		}
	})
}

export type ManorOptions = {readonly hasDoors?: boolean; readonly height: number; readonly kind: number}

// A row of house fronts, their backs behind them.
export function manor(bed: Bed, at: Vec3, angle: number, count: number, own: ManorOptions) {
	const spot = frame(at, angle)
	const hasDoors = own.hasDoors ?? false
	forRange(0, count, index => {
		const middle = (index - Number.decrement(count) / 2) * HOUSE_DEPTH
		bed.box(spot(middle, own.height * 0.5 - 0.25, -2.14), [HOUSE_DEPTH, own.height + 0.5, 4.27], {
			angle,
			kind: own.kind === KIND.shutters && index % 3 === 1 ? KIND.moss : own.kind,
			top: KIND.pale
		})
		bed.box(spot(middle, own.height - 0.05, -2.14), [HOUSE_DEPTH + 0.056, 0.21, 4.67], {angle, kind: KIND.pale})
		bed.box(spot(middle, 0.31, 0.06), [HOUSE_DEPTH, 0.61, 0.296], {angle})
		bed.box(spot(middle - HOUSE_DEPTH * 0.5, 1.61, 0.14), [0.34, 3.54, 0.35], {angle})
		const back = spot(middle, 0, -1.92)
		bed.guard(back[0], back[2], HOUSE_DEPTH, 4.48, angle)
		if (hasDoors && (index % 3 === 1 || count === 1)) door(bed, spot(middle, 0, 0.263), angle)
		if (index % 2 === 0) {
			bed.leaves(spot(middle + 0.18, own.height - 0.377, 0.16), 4.99, 2.38, {
				angle,
				bend: 0.08,
				kind: own.kind === KIND.plaster ? KIND.rose : KIND.vine
			})
		} else {
			pot(bed, spot(middle, own.height + 0.11, -0.94), 1.16)
		}
	})
}

export type ArchOptions = {
	readonly angle?: number
	readonly height: number
	readonly isFar?: boolean
	readonly width: number
}

// One arch on two pillars. Nobody comes near a far one, so it takes no room on the ground.
export function arch(bed: Bed, at: Vec3, own: ArchOptions) {
	const angle = own.angle ?? 0
	const spot = frame(at, angle)
	const radius = own.width * 0.5
	const height = own.height - radius
	for (const side of [-1, 1]) {
		const x = side * (radius + 0.37)
		forRange(0, 3, index => {
			bed.box(spot(x, -2.86 + ((height + 2.86) * (index + 0.5)) / 3), [0.78, (height + 2.86) / 3 + 0.001, 1.18], {
				angle
			})
		})
		bed.box(spot(x, height - 0.17), [1.049, 0.36, 1.39], {angle, kind: KIND.pale})
		const foot = spot(x)
		if (!(own.isFar ?? false)) bed.guard(foot[0], foot[2], 1.12, 1.39, angle)
	}
	function point(turn: number, reach: number, z: number) {
		return spot(reach * Math.cos(turn), height + reach * Math.sin(turn), z)
	}
	forRange(0, 13, index => {
		const from = (index * Math.PI) / 13
		const to = from + Math.PI / 13
		const outer = radius + 0.721 + bed.dice.roll() * 0.13
		for (const z of [-0.56, 0.56]) {
			bed.face([point(from, outer, z), point(to, outer, z), point(to, radius, z), point(from, radius, z)], {
				kind: KIND.pale,
				pigment: scaled(WHITE, 0.87 + bed.dice.roll() * 0.19)
			})
		}
		bed.face(
			[point(from, radius, 0.56), point(to, radius, 0.56), point(to, radius, -0.56), point(from, radius, -0.56)],
			{kind: KIND.moss, pigment: COLD}
		)
		bed.face([point(from, outer, 0.56), point(to, outer, 0.56), point(to, outer, -0.56), point(from, outer, -0.56)], {
			kind: KIND.pale
		})
	})
	bed.leaves(spot(-radius * 0.76, height + radius * 0.94, 0.486), 2.52, 2.35, {angle, kind: KIND.vine})
	bed.leaves(spot(0.63 * radius, height + radius * 0.92, 0.518), 2.06, 2.46, {angle, kind: KIND.vine})
}
