// The upper garden, from the landing to the sun court where the enemy waits.
import {KIND, WHITE, hex} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {gardener, rake} from './garden-gardeners.ts'
import {glassHouse, roseHouse} from './garden-glass.ts'
import {grove, orchard, petals, pot} from './garden-plants.ts'
import {arch, border, door, manor} from './garden-walls.ts'
import {scaled} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The middle of the court, and of everything behind it.
export const COURT = -2.89

const GOLD = hex(0xe2_af_2b)
const PINK = hex(0xff_dd_be)
const YELLOW = hex(0xff_ce_53)
const CRIMSON = hex(0xc3_38_46)
const LEMON = hex(0xf9_dc_5c)

// A flat place to walk on, painted with one whole sheet.
export function court(
	bed: Bed,
	at: Vec3,
	wide: number,
	deep: number,
	own: {readonly kind: number; readonly slab: string}
) {
	const [x, y, z] = at
	bed.face(
		[
			[x - wide / 2, y, z - deep / 2],
			[x + wide / 2, y, z - deep / 2],
			[x + wide / 2, y, z + deep / 2],
			[x - wide / 2, y, z + deep / 2]
		],
		{kind: own.kind}
	)
	bed.slab([x, y, z, wide, deep, 1, 0, 0, own.slab])
}

// Through the old nursery on the left, or along the wheel's water: both meet on the landing.
export function buildNursery(bed: Bed, top: number, exit: number) {
	court(bed, [1, top, -(exit + 22.5) * 0.5], 11.4, 22.5 - exit, {kind: KIND.cobbles, slab: 'water'})
	forRange(0, 8, index => {
		const x = 1.02 + index * 0.651
		bed.box(
			[x + 0.651 / 2, top - 0.055, -exit - 0.11],
			[0.651 - 0.011, 0.167 + 0.023 * Math.cos(index), 0.25 + 0.039 * Math.sin(index * 4)],
			{top: KIND.pale}
		)
	})
	forRange(0, 4, index => {
		bed.leaves([5.96, top + 0.26, -exit - 0.38 - index * 0.21], 0.92, 0.72, {angle: index * 0.41, kind: KIND.lily})
	})
	border(bed, [-4.7, top, -exit], [0.9, -exit])
	border(bed, [6.11, top, -exit], [6.7, -exit], 'red')
	border(bed, [6.7, top, -exit], [6.7, -22.5], 'red')
	border(bed, [-4.7, top, -22.5], [-4.7, -exit])
	border(bed, [-10.67, top, -22.5], [-4.7, -22.5])
	border(bed, [3.42, top, -22.5], [6.7, -22.5], 'red')
	manor(bed, [-5.41, top, -17.29], Math.PI / 2, 2, {hasDoors: true, height: 4.1, kind: KIND.shutters})
	orchard(bed, [-3.76, top, -15.86], 1.52)
	orchard(bed, [-3.47, top, -20.56], 1.17)
	const worker = gardener(bed, [-3.52, top, -18.48], 1.5, 2)
	rake(bed, [-4.52, top, -19.83], Math.PI / 2)
	pot(bed, [-4.01, top, -19.56], 0.63, {isBare: true})
	bed.guard(-4.01, -19.56, 0.49, 0.5)
	orchard(bed, [5.32, top, -14.05], 1.2)
	orchard(bed, [5.43, top, -20.99], 1.02)
	petals(bed, [4.66, top, -16.03], 1.43, GOLD)
	petals(bed, [-3.01, top, -20.56], 1.79, PINK)
	arch(bed, [1.09, top, -21.76], {height: 5.57, width: 6.19})
	return worker
}

// The manor looks east; behind its shutters runs the longer, cool passage.
export function buildManor(bed: Bed, top: number) {
	court(bed, [-3.625, top, -30], 14.09, 15, {kind: KIND.floor, slab: 'street'})
	for (const z of [-22.5, -37.5]) {
		forRange(0, 11, index => {
			bed.box([-8.66 + index * 1.14, top - 0.031, z], [1.128, 0.104, 0.491], {
				kind: KIND.pale,
				pigment: scaled(WHITE, 0.87 + bed.dice.roll() * 0.17)
			})
		})
	}
	border(bed, [-10.67, top, -37.5], [-10.67, -22.5], 'low')
	border(bed, [3.42, top, -22.5], [3.42, -37.5], 'low')
	manor(bed, [-1.39, top, -28.61], Math.PI / 2, 2, {height: 4, kind: KIND.windows})
	for (const side of [-1, 1]) {
		const isNear = side === 1
		const z = -28.61 + side * 4.31
		const angle = isNear ? 0 : Math.PI
		door(bed, [-3.54, top, z + 0.016 * side], angle)
		// The far pot stands past the corner, so a knight still fits beside the bench.
		orchard(bed, [isNear ? -6.34 : -5.14, top, isNear ? -24.68 : z + 0.56 * side], 0.91)
		bed.leaves([-3.49, top + 3.99, z], 4.24, 2.56, {angle, kind: KIND.vine})
	}
	glassHouse(bed, [-3.55, top + 4.18, -28.61], {angle: Math.PI / 2, bays: 2, height: 0.53, radius: 1.99})
	forRange(0, 3, index => {
		orchard(bed, [-9.91, top, -24.29 - index * 4.5], 0.9)
	})
	for (const z of [-26, -31]) orchard(bed, [-6.35, top, z], 0.91)
	const worker = gardener(bed, [-6.48, top, -29.22], -1.66, 3)
	rake(bed, [-5.71, top, -28.3], -Math.PI / 2)
	petals(bed, [-6.29, top, -26.67], 1.69, YELLOW)
	forRange(0, 5, index => {
		const z = -24 - index * 2.36
		bed.leaves([3.49, top + 0.51, z], 2.83, 1.3, {angle: -Math.PI / 2, bend: 0.081, kind: KIND.lily})
		bed.runner([3.81, top + 0.52, z], 1.74, 1.76, -Math.PI / 2)
	})
	for (const z of [-26, -33]) grove(bed, [-16.1, top + 0.25, z], 3.2)
	// The weir below the wheel.
	bed.box([7.21, top - 2.37, -29.65], [7.36, 3.16, 15.92], {top: KIND.water})
	forRange(0, 4, index => {
		bed.runner([4.18 + index * 1.74, top - 0.54, -21.48], 2.3, 4.6)
	})
	return worker
}

export function buildCourt(bed: Bed, top: number) {
	court(bed, [COURT, top, -46.1], 17.2, 17.2, {kind: KIND.sun, slab: 'street'})
	border(bed, [-11.49, top, -37.5], [-10.67, -37.5])
	border(bed, [3.42, top, -37.5], [5.71, -37.5], 'red')
	border(bed, [-11.49, top, -54.7], [-11.49, -37.5])
	border(bed, [5.71, top, -37.5], [5.71, -54.7], 'red')
	border(bed, [-11.49, top, -54.7], [COURT - 2.71, -54.7])
	border(bed, [COURT + 2.71, top, -54.7], [5.71, -54.7])
	manor(bed, [-11.72, top, -46.1], Math.PI / 2, 4, {hasDoors: true, height: 5.18, kind: KIND.shutters})
	forRange(0, 3, index => {
		const z = -40.32 - index * 5.79
		arch(bed, [6.16, top, z], {angle: -Math.PI / 2, height: 6.7, isFar: true, width: 4.95})
		bed.runner([6.15, top + 5.88, z], 3.06, 6.43, -Math.PI / 2)
	})
	roseHouse(bed, [11.98, top - 2, -47.17], {angle: -Math.PI / 2, bays: 5, height: 4.61, radius: 4})
	for (const side of [-1, 1]) {
		for (const end of [-1, 1]) {
			const at = [COURT + 7.26 * side, top, -46.1 + 7.49 * end] satisfies Vec3
			orchard(bed, at, 1.24 + bed.dice.roll() * 0.27)
			petals(bed, at, 2.2, side > 0 ? CRIMSON : LEMON)
		}
	}
	arch(bed, [COURT, top, -54.62], {height: 5.78, width: 5.46})
}
