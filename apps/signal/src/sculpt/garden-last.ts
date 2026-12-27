// Behind the court: nine steps, the last intact orangery, and all that is only ever seen from afar.
import {Array, Number} from 'effect'

import {COLD, CREAM, KIND, hex, panel} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {gardener, rake} from './garden-gardeners.ts'
import {glassHouse} from './garden-glass.ts'
import {grove, orchard, petals, pot} from './garden-plants.ts'
import {COURT, court} from './garden-upper.ts'
import {arch, border, manor} from './garden-walls.ts'
import {scaled} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const PALE_LEMON = hex(0xff_ec_8d)
const FEATHER = hex(0x29_35_4a)

function steps(bed: Bed, top: number) {
	for (const index of Array.range(0, 8)) {
		const z = -54.7 - index * 0.49
		const y = top + 0.171 * Number.increment(index)
		bed.slab([COURT, y, z - 0.245, 5.44, 0.49, 0.56, 0, 0, 'steps'])
		forRange(0, 4, stone => {
			const x = COURT - 2.72 + stone * 1.36
			const v = 0.035 + 0.69 * bed.dice.roll()
			bed.face(
				[
					[x, y, z - 0.49],
					[x + 1.36, y, z - 0.49],
					[x + 1.36, y, z],
					[x, y, z]
				],
				{kind: KIND.pale, panel: panel(0.04, v, 0.64, v + 0.212), pigment: scaled(CREAM, 0.83 + 0.17 * bed.dice.roll())}
			)
		})
		bed.face(
			[
				[COURT - 2.72, y, z],
				[COURT + 2.72, y, z],
				[COURT + 2.72, y - 0.174, z],
				[COURT - 2.72, y - 0.174, z]
			],
			{kind: KIND.step, panel: panel(0.03, 0.33, 0.98, 0.656)}
		)
		for (const side of [-1, 1]) {
			const x = COURT + side * 2.84
			bed.box([x, y - 0.2, z - 0.245], [0.42, 1.69, 0.494], {top: KIND.pale})
			bed.guard(x, z - 0.245, 0.64, 0.49)
			if (index % 3 === 0) {
				bed.leaves([x, y + 0.6, z], 1.96, 0.74 + bed.dice.roll() * 0.37, {
					angle: side * 1.11,
					kind: side > 0 ? KIND.rose : KIND.lily
				})
			}
		}
	}
}

export function buildOrangery(bed: Bed, below: number) {
	steps(bed, below)
	const top = below + 1.539
	court(bed, [COURT, top, -64.56], 11.9, 10.9, {kind: KIND.cobbles, slab: 'water'})
	forRange(0, 9, index => {
		bed.box([COURT - 2.46 + 0.614 * index, top - 0.051, -59.22], [0.596, 0.142, 0.27 + 0.047 * Math.sin(index * 4)], {
			top: KIND.pale
		})
	})
	border(bed, [COURT - 5.95, top, -59.11], [COURT - 2.72, -59.11])
	border(bed, [COURT + 2.72, top, -59.11], [COURT + 5.95, -59.11])
	border(bed, [COURT - 5.95, top, -70.01], [COURT - 5.95, -59.11], 'low')
	border(bed, [COURT + 5.95, top, -59.11], [COURT + 5.95, -70.01], 'red')
	border(bed, [COURT - 5.95, top, -70.01], [COURT + 5.95, -70.01])
	manor(bed, [COURT, top, -70.16], 0, 3, {hasDoors: true, height: 6.29, kind: KIND.shutters})
	glassHouse(bed, [COURT, top + 6.32, -72.6], {angle: 0, bays: 3, height: 1.14, radius: 2.33})
	manor(bed, [COURT - 6.1, top - 0.22, -64.59], Math.PI / 2, 3, {height: 4.62, kind: KIND.windows})
	glassHouse(bed, [COURT - 8.74, top + 4.4, -64.6], {angle: Math.PI / 2, bays: 3, height: 0.4, radius: 2.41})
	for (const side of [-1, 1]) {
		forRange(0, 3, index => {
			const at = [COURT + side * (4.97 - 0.36 * bed.dice.roll()), top, -60.38 - index * 3.94] satisfies Vec3
			orchard(bed, at, 1.04 + 0.48 * bed.dice.roll())
			petals(bed, at, 1.24, PALE_LEMON)
		})
	}
	const worker = gardener(bed, [COURT - 2.14, top, -68.96], 0.28, 1)
	rake(bed, [COURT - 3.41, top, -69.84], 0)
	pot(bed, [COURT - 3.31, top, -69.21], 0.67, {isBare: true})
	bed.guard(COURT - 3.31, -69.21, 0.55, 0.55)
	for (const z of [-61, -66]) grove(bed, [10.03, top - 0.3, z], 2.2)
	return worker
}

// What whoever turns around sees: a closed house at the foot, and the aqueduct beyond.
export function buildBehind(bed: Bed) {
	manor(bed, [0.04, 0, 6.31], Math.PI, 2, {height: 4.87, kind: KIND.windows})
	border(bed, [3.46, 0, 3.92], [-3.45, 3.92])
	orchard(bed, [-2.63, 0, 3.11], 1.28)
	orchard(bed, [2.93, 0, 3.01], 1.17)
	forRange(0, 2, index => {
		grove(bed, [-11.6, 1.49, -7 - index * 7], 3.21)
		grove(bed, [19.96, -1.47, 6.51 - index * 4], 2.15)
	})
	for (const x of [-18, 17]) {
		forRange(x > 0 ? 6 : 0, 10, index => {
			const y = 2.8 + 2.4 * Math.sin(index * 0.95) + (x > 0 ? 2.36 : 0)
			const z = 5 - index * 8.15
			arch(bed, [x, y - 8, z], {angle: Math.PI / 2, height: 11.74, isFar: true, width: 7.28})
			bed.box([x, y + 4.16, z], [2.37, 0.91, 8.48])
			if (index % 3 === 0) bed.leaves([x, y + 5.33, z], 3.83, 2.38, {angle: 1.12, bend: 0.15, isRound: true})
		})
	}
	forRange(-2, 3, index => {
		arch(bed, [index * 8.1, -4, 12.1], {height: 11.62, isFar: true, width: 7.33})
		bed.box([index * 8.1, 8.17, 12.14], [8.13, 1.08, 1.93])
		if (index % 2 === 0) bed.leaves([index * 8.1, 9.82, 12.03], 5.21, 3.24, {kind: KIND.cypress, pigment: COLD})
	})
}

export function buildSwallows(bed: Bed) {
	forRange(0, 27, () => {
		const x = -7 + bed.dice.roll() * 14
		const y = 7.5 + bed.dice.roll() * 4
		const z = -bed.dice.roll() * 66
		for (const side of [-1, 1]) {
			const tip = [x + side * 0.19, y + 0.035, z - 0.122] satisfies Vec3
			const back = [x + side * 0.177, y + 0.037, z - 0.047] satisfies Vec3
			bed.face([[x, y, z - 0.074], tip, back, [x, y, z + 0.103]], {
				kind: KIND.swallow,
				panel: [
					[0, z],
					[0.55, z],
					[0.55, z],
					[0, z]
				],
				pigment: FEATHER
			})
			bed.face([tip, [x + side * 0.39, y + 0.076, z + 0.027], back], {
				kind: KIND.swallow,
				panel: [
					[0.55, z],
					[1, z],
					[0.55, z]
				],
				pigment: FEATHER
			})
		}
	})
}
