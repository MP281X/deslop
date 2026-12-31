// The great trees of the Rootvault. Their roots stand on the ground at five places and leave a way through between them.
import {Array, Option, pipe} from 'effect'

import {climateAt} from './climate.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Stamp} from './mason.ts'
import {larger, smaller} from './math.ts'
import type {Solid} from './solid.ts'
import {makeBox} from './solid.ts'
import {FIELD, scatter} from './survey.ts'
import {distanceToRoad} from './watershed.ts'
import type {Leg, Watershed} from './watershed.ts'

const ROOTS: readonly Bole[] = [
	[-3.33, -3.76, 0.77, 0.61, -0.15, -3, 2.7],
	[3.79, -3.48, 0.97, 0.76, 0, -3, 2.7],
	[-4.64, 2.64, 0.7, 0.51, 0.225, -3, 2.7],
	[3.32, 3.99, 0.67, 0.65, 0.75, -3, 2.7],
	[5.75, -0.13, 0.39, 0.34, 0.225, -3, 2.7],
	[-2.85, -3.08, 0.55, 0.58, 0.3, 2.7, 4.55],
	[3.22, -3.02, 0.83, 0.69, -0.075, 2.7, 4.55]
]
const TRUNKS = {
	giant: [
		[-3.91, 1.74, 0.56, 0.56, -0.375, 2.7, 4.55],
		[2.7, 3.33, 0.35, 0.66, 0.375, 2.7, 4.55],
		[-0.45, 0.16, 1.51, 1.73, 0.075, 5.45, 9.5],
		[-2.18, 0.7, 0.78, 1.04, 0, 9.5, 15.1],
		[-3.21, 1.1, 0.98, 0.9, 0, 15.1, 18.5]
	],
	giant_b: [
		[-2.6, -4.46, 0.5, 0.53, 0, -3, 3],
		[2.6, -4.46, 0.5, 0.53, 0, -3, 3],
		[0.3, -0.05, 2.2, 0.85, 0, 5.45, 8.9],
		[-3.03, 1.05, 0.54, 0.51, 0.375, 8.9, 12.7],
		[2.38, -0.81, 0.59, 1.08, -0.15, 8.9, 12.7]
	]
} as const satisfies Record<string, readonly Bole[]>
// Centre, half sizes and turn of every root, knee and trunk, then where it begins and ends.
type Bole = readonly [x: number, z: number, hx: number, hz: number, turn: number, low: number, high: number]
export type Elder = {
	readonly solids: readonly Solid[]
	readonly stamps: readonly Stamp[]
	readonly x: number
	readonly z: number
}

export function elderOf(
	land: Watershed,
	cell: {readonly i: number; readonly j: number; readonly roads: readonly Leg[]},
	place: Option.Option<{readonly x: number; readonly z: number}>
): Option.Option<Elder> {
	return Array.findFirst(Array.range(0, 7), k => {
		const x = cell.i * FIELD + 10 + 20 * scatter(cell.i, cell.j, land.seed + 520 + k)
		const z = cell.j * FIELD + 10 + 20 * scatter(cell.i, cell.j, land.seed + 540 + k)
		if (climateAt(x, z, land.seed).root < 0.5 + 0.3 * scatter(cell.i, cell.j, land.seed + 560)) return Option.none()
		if (
			distanceToRoad(cell.roads, x, z) < 8 ||
			land.reserved(x, z, 11) ||
			Option.exists(place, one => exactHypot(one.x - x, one.z - z) < 15)
		) {
			return Option.none()
		}
		const beds = pipe(
			ROOTS,
			Array.take(5),
			Array.map(root => land.read(x + root[0], z + root[1], 'bed'))
		)
		const low = Array.reduce(beds, Infinity, smaller)
		if (Array.reduce(beds, -Infinity, larger) - low > 1.7 || low < land.read(x, z, 'water') + 0.5) return Option.none()
		// Its lowest boughs hang over open air, never into a bank beside it.
		if (
			Array.some(
				Array.range(0, 7),
				n => land.read(x + 13 * exactCos(n * 0.7854), z + 13 * exactSin(n * 0.7854), 'bed') > low + 5
			)
		) {
			return Option.none()
		}
		const seed = scatter(cell.i, cell.j, land.seed + 580)
		const part = scatter(cell.i, cell.j, land.seed + 581) < 0.6 ? 'giant' : 'giant_b'
		const angle = seed * Math.PI * 2
		const size = 0.92 + 0.22 * scatter(cell.i, cell.j, land.seed + 582)
		const y = low - 0.15
		const c = exactCos(angle)
		const s = exactSin(angle)
		return Option.some({
			solids: Array.map([...ROOTS, ...TRUNKS[part]], bole =>
				makeBox({
					a: angle + bole[4],
					hx: bole[2] * size,
					hz: bole[3] * size,
					name: 'elder',
					stand: bole[6] > 5,
					x: x + (bole[0] * c - bole[1] * s) * size,
					y0: y + bole[5] * size,
					y1: y + bole[6] * size,
					z: z + (bole[0] * s + bole[1] * c) * size
				})
			),
			stamps: [{at: [x, y, z], part, seed, size: [16 * size, 34 * size, 16 * size], turn: [c, s]}],
			x,
			z
		})
	})
}
