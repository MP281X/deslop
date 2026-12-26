// The first terrace: where a visit begins, under the pergola, with the cold hothouse beside it and the old house ahead.
import {Array, Number, Tuple, pipe} from 'effect'

import {COLD, CREAM, DUSK, KIND, WHITE, hex} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {glassHouse, roseHouse, wheel} from './garden-glass.ts'
import {pot} from './garden-plants.ts'
import {door} from './garden-walls.ts'
import {frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const TAR = hex(0x17_1f_36)
const CRACK = hex(0x44_33_3d)
const PETAL = hex(0xff_fc_de)

type Row = readonly [Vec3, Vec3, Vec3]

export function buildFloor(bed: Bed) {
	bed.slab([0, 0, -0.2, 7.19, 8.48, 1, 0, 0, 'street'])
	const rows = Array.makeBy(47, index => {
		const z = -4.44 + (8.48 * index) / 46
		const edge = 3.41 + 0.21 * Math.sin(z * 1.35) + bed.dice.roll() * 0.164
		const inner = edge - 0.27 - bed.dice.roll() * 0.25
		return [
			[-3.594, 0, z],
			[inner, 0, z],
			[edge, -0.051 * bed.dice.roll(), z]
		] satisfies Row
	})
	pipe(
		rows,
		Array.zip(Array.drop(rows, 1)),
		Array.forEach((pair, index) => {
			const [a, b, c] = pair[0]
			const [d, e, f] = pair[1]
			for (const points of [
				[a, b, e, d],
				[b, c, f, e]
			]) {
				bed.face(points, {
					kind: KIND.floor,
					panel: Array.map(points, point => Tuple.make((point[0] + 3.594) / 7.19, (point[2] + 4.44) / 8.48)),
					pigment: CREAM
				})
			}
			const u = (index % 21) / 21
			bed.face([c, f, add(f, UP, -3.43), add(c, UP, -3.43)], {
				kind: KIND.bleed,
				panel: [
					[u, 0],
					[u + 0.047, 0],
					[u + 0.047, 1],
					[u, 1]
				]
			})
			if (Number.increment(index) % 4 === 0) {
				bed.plank(b, f, {height: 0.011, kind: KIND.plain, pigment: CRACK, width: 0.022})
			}
		})
	)
	bed.box([-0.91, 0.039, -4.41], [2.64, 0.072, 0.089])
	bed.guard(-3.53, -0.2, 0.25, 8.5)
	bed.guard(-3.12, -4.016, 1.88, 1.17)
	bed.guard(-1.81, -3.93, 1.02, 1.03)
	bed.guard(3.41, -0.2, 0.25, 8.5)
	bed.guard(0.06, 3.92, 7.2, 0.14)
}

export function buildHouse(bed: Bed) {
	// The stone and a hand's width around it, not the soft vines.
	bed.guard(-1.66, -12.1, 4.34, 5.18, 0.38)
	bed.guard(-3.13, -13.95, 2.52, 1.75)
	bed.box([-1.66, 1.38, -12.1], [3.68, 5.09, 4.62], {angle: 0.38})
	bed.box([-1.66, 3.96, -12.1], [3.93, 0.18, 4.89], {angle: 0.38, kind: KIND.pale, pigment: CREAM})
	pot(bed, [-2.39, 4.06, -13.24], 0.85, {isOnRoof: true})
	bed.leaves([-1.89, 4.05, -14.42], 3.21, 1.61, {angle: 3.52, kind: KIND.vine})
	bed.leaves([-0.37, 3.98, -13.27], 2.39, 1.53, {angle: 1.96, kind: KIND.vine})
	bed.leaves([-3.03, 4.19, -13.55], 1.85, 0.88, {angle: 2.88, kind: KIND.lily})
	bed.leaves([-1.2, 3.89, -9.41], 3.27, 1.62, {angle: 0.3, kind: KIND.vine})
	door(bed, [-1.03, 1.49, -9.69], 0.38)
	forRange(0, 3, index => {
		bed.leaves([-6.59 - index * 0.84, 4.34, -15.86], 3.98, 5.17 - index * 0.24, {angle: 0.12, kind: KIND.cypress})
	})
	const angle = 0.93
	const spot = frame([-2.81, 0.69, -6.47], angle)
	bed.box(spot(0, 1.31, -2.36), [8.42, 4.77, 4.7], {angle, pigment: [0.88, 0.97, 0.91]})
	bed.box(spot(0, 3.76, -2.21), [8.64, 0.24, 4.96], {angle, kind: KIND.pale, pigment: CREAM})
	bed.box(spot(0, -0.55, 0.63), [8.66, 1.03, 1.43], {angle})
	bed.box(spot(0, -0.076, 0.65), [8.74, 0.151, 1.4], {angle, kind: KIND.pale, top: KIND.water})
	bed.guard(-2.24, -6.04, 8.4, 1.31, angle)
	door(bed, spot(), angle)
	bed.runner(spot(0.057, 0.023, 1.42), 1.72, 0.88, angle)
	for (const index of [-3, -2, 2, 3]) {
		bed.leaves(spot(index * 1.1, 3.15, 0.02), 2.1, 1.86, {angle, kind: KIND.vine})
	}
	pot(bed, spot(-2.2, 0, 0.65), 1.16)
	forRange(-2, 2, index => {
		pot(bed, spot(index * 1.68, 3.88, -1), 1.15)
	})
	bed.leaves(spot(3.84, 3.56, -2.61), 3.49, 1.86, {angle: 2.53, kind: KIND.vine})
	bed.leaves(spot(3.84, 3.64, -1.12), 2.51, 1.66, {angle: 2.41})
}

export function buildPergola(bed: Bed) {
	wheel(bed, [12.99, 9.55, -33], 6.83, 0.56)
	roseHouse(bed, [13.71, 2.1, -11], {angle: -1.11, bays: 4, height: 1.72, radius: 3.16})
	glassHouse(bed, [-6.86, 0, 1.4], {angle: Math.PI / 2, bays: 3, height: 3.03, radius: 3.34})
	const beam = {kind: KIND.plain, pigment: TAR}
	forRange(0, 5, index => {
		const z = 3.13 - index * 1.46
		bed.plank([-3.56, 3.4, z], [0.11, 5.54, z], {...beam, height: 0.15, width: 0.129})
		bed.leaves([-3.44, 3.64, z], 2.67, 1.74, {angle: 0.1, kind: KIND.ivy})
		if (index < 4) bed.leaves([0.11, 4.98, z], 2.61, 2.42, {angle: 0.13, kind: KIND.ivy})
	})
	bed.plank([-0.17, 5.01, 4], [-0.17, 5.01, -3.3], {...beam, height: 0.17, width: 0.154})
	forRange(0, 5, index => {
		const x = -3.44 + index * 0.76
		const y = 3.42 + index * 0.48
		bed.plank([x, y, 2.84], [x, y, -3.69], {...beam, height: 0.12, width: 0.094})
	})
	forRange(0, 3, index => {
		bed.face(
			[
				[-2.49 + index * 0.13, 5.44, -1.79],
				[-2.19 + index * 0.19, 5.44, -1.79],
				[2.67 + index * 0.57, 0.03, -2.99],
				[-0.11 + index * 0.32, 0.03, -2.99]
			],
			{kind: KIND.beam, pigment: [1, 0.93, 0.758]}
		)
	})
}

// The potting bench and what grows over the edges.
export function buildBench(bed: Bed) {
	bed.box([-2.46, 0.92, -0.31], [1.89, 0.121, 3.18], {kind: KIND.timber, pigment: DUSK})
	for (const x of [-3.24, -1.68]) {
		for (const z of [-1.76, 1.13]) bed.box([x, 0.45, z], [0.125, 0.95, 0.132], {kind: KIND.timber, pigment: DUSK})
	}
	bed.guard(-2.46, -0.31, 1.92, 3.21)
	pot(bed, [-2.09, 0.989, -0.91], 0.854, {pigment: [0.98, 0.97, 0.85]})
	pot(bed, [-2.64, 0.989, 0.17], 1.09, {isBare: true, pigment: DUSK})
	pot(bed, [-1.86, 0.989, 0.64], 0.76, {isBare: true, pigment: COLD})
	bed.leaves([-2.81, 0.58, 1.29], 1.84, 1.83, {kind: KIND.ivy})
	forRange(0, 5, () => {
		bed.leaves([-3 + 0.16 * bed.dice.roll(), 1.63, bed.dice.roll() * 5], 1.99, 2.7, {angle: 0.26, kind: KIND.ivy})
	})
	forRange(0, 3, index => {
		bed.leaves([2.62 + index * 0.32, 0.42, 2.21 + index * 0.57], 2.13, 1.53, {kind: KIND.ivy})
	})
	forRange(0, 2, index => {
		const x = 4.36 + index * 3.1
		const z = -4.53 - bed.dice.roll() * 0.16
		bed.face(
			[
				[x - 1.61, 1.1 + index * 0.84, z],
				[x + 1.61, 1.94 + index * 0.84, z],
				[x + 1.61, -2.14, z],
				[x - 1.61, -2.14, z]
			],
			{kind: KIND.bleed}
		)
		bed.leaves([x, 1.63 + index * 0.7, z], 3.53, index === 0 ? 1.14 : 1.47, {
			angle: 0.24,
			bend: 0.09,
			kind: KIND.rose,
			pigment: CREAM
		})
	})
	forRange(0, 2, index => {
		bed.leaves([-0.14 + index * 0.89, 4.66, -1.6], 1.75, 1.62, {kind: KIND.ivy})
	})
	forRange(0, 55, index => {
		const x = ((index % 7) - 3) * 0.51 + 0.036 * bed.dice.roll()
		const z = -1 - bed.dice.roll() * 2.4
		bed.face(
			[
				[x, 3.71, z],
				[x + 0.019, 3.722, z],
				[x + 0.019, 3.696, z]
			],
			{kind: KIND.petal, pigment: PETAL}
		)
	})
	forRange(0, 4, index => {
		const turn = index * 2.23
		bed.leaves([2.84 + 0.37 * Math.sin(turn), 0.34, 2 + 0.25 * Math.cos(turn)], 1.58, 1.46, {
			angle: -0.69,
			kind: KIND.ivy
		})
	})
	forRange(0, 3, index => {
		bed.box([-1.9, 0.146 + index * 0.14, 1.73], [1.21, 0.131, 0.84], {kind: KIND.timber, pigment: COLD})
		forRange(0, 3, bowl => {
			const at = [-2.23 + bowl * 0.31, 0.539, 1.58 + index * 0.21] satisfies Vec3
			bed.drum(add(at, [0, -0.116, 0]), at, {end: 0.158, kind: KIND.clay, pigment: DUSK, radius: 0.043, sides: 9})
			bed.drum(at, add(at, [0, 0.128, 0]), {end: 0.063, kind: KIND.clay, pigment: COLD, radius: 0.158, sides: 9})
		})
	})
	bed.guard(-1.91, 1.73, 1.2, 0.84)
	bed.leaves([-1.93, 0.62, 1.91], 1.45, 0.78, {kind: KIND.lemon, pigment: WHITE})
}
