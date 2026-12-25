// A moth as wide as a house: painted wings with eyes on them, feathers for feelers, and the heart on its chest.
import {Array, Function, Number, Option, pipe} from 'effect'

import {PAINT, around, beast, both, disc, heart, twice, way, wild} from './beast.ts'
import type {Mark} from './beast.ts'
import {egg, rod} from './clay.ts'

import {MOTH, MOTH_REST} from '#giants/moth.ts'
import {add, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// The right feeler, from the head to its end.
const STEM: readonly Vector[] = [
	[0.05, 0.11, 0.05],
	[0.2, 0.34, 0.08],
	[0.42, 0.5, 0.12],
	[0.64, 0.52, 0.16]
]
const OWN = {cream: 10, plum: 11, rose: 9, sea: 13, white: 15} as const

function of(pair: readonly [left: number, right: number], side: number) {
	return side < 0 ? pair[0] : pair[1]
}

// Leaves of a wing: how far out, how high and how wide the end of each is.
function wing(bone: number, side: number, ends: readonly Vector[]) {
	return Array.map(ends, end =>
		rod(bone, [0, 0, 0], [side * end[0], end[1], 0], 0.07, end[2], {flat: [0, 0, 1], thin: 9})
	)
}

// Its colours lie in rings round where a wing begins.
function ringed(
	bands: readonly (readonly [from: number, colour: number])[],
	otherwise: number,
	away: (p: Vector) => number
) {
	return (p: Vector) => {
		const out = away(p)
		return pipe(
			bands,
			Array.findFirst(band => out > band[0]),
			Option.match({onNone: Function.constant(otherwise), onSome: band => band[1]})
		)
	}
}

// An eye on a wing.
function spot(side: number, x: number, y: number, size: number) {
	return [
		{
			colour: OWN.plum,
			lift: 0.004,
			points: around(18, (angle, n) => {
				const wide = size * 1.15 * (1 + (n % 2) * 0.12)
				return [[side * (x + Math.cos(angle) * wide), y + Math.sin(angle) * size * 1.15] as const]
			})
		},
		{colour: OWN.sea, lift: 0.009, points: disc(18, side * x, y, size * 0.92)},
		{colour: PAINT.eye, lift: 0.014, points: disc(18, side * x, y, size * 0.66)},
		{colour: PAINT.ink, lift: 0.019, points: disc(18, side * x, y, size * 0.38)},
		{colour: OWN.white, lift: 0.024, points: disc(8, side * (x - 0.03), y + 0.04, size * 0.11)}
	] satisfies readonly Mark[]
}

export const mothClay = beast('moth', () => ({
	faces: [
		{
			bone: MOTH.head,
			marks: [
				...twice([
					{colour: PAINT.ink, lift: 0.004, points: disc(12, 0.085, 0.02, 0.055, 0.05)},
					{colour: PAINT.eye, lift: 0.01, points: disc(10, 0.082, 0.02, 0.036, 0.034)},
					{colour: PAINT.ink, lift: 0.015, points: disc(8, 0.08, 0.02, 0.012, 0.022)}
				]),
				{
					colour: PAINT.heart,
					lift: 0.006,
					points: [
						[-0.012, 0.13],
						[0.012, 0.13],
						[0.018, 0.08],
						[0, 0.03],
						[-0.018, 0.08]
					]
				}
			],
			part: 6
		},
		// On both sides of all four wings.
		...both(side => [
			{bone: of(MOTH.wings, side), marks: spot(side, 0.95, 0.34, 0.2), part: 0},
			{bone: of(MOTH.wings, side), isBehind: true as const, marks: spot(side, 0.95, 0.34, 0.2), part: 0},
			{bone: of(MOTH.lows, side), marks: spot(side, 0.6, -0.4, 0.16), part: 1},
			{bone: of(MOTH.lows, side), isBehind: true as const, marks: spot(side, 0.6, -0.4, 0.16), part: 1}
		])
	],
	parts: [
		{
			cell: 0.03,
			colour: PAINT.cloak,
			look: {
				along: p => [Math.sign(p[0]), 0.3, 0],
				pick: ringed(
					[
						[1.03, PAINT.dark],
						[0.95, OWN.cream],
						[0.84, OWN.plum],
						[0.6, PAINT.gold],
						[0.52, PAINT.skin],
						[0.3, PAINT.cloak]
					],
					OWN.rose,
					p => {
						const x = Math.abs(p[0]) - 0.12
						const y = p[1] - 0.24
						const angle = Math.atan2(y, x)
						return Math.hypot(x, y) / (1.42 - Number.max(0, 0.45 - angle) * 0.62) + Math.sin(angle * 15) * 0.018
					}
				),
				size: 0.12,
				strokes: 26,
				tilt: 0.05
			},
			lumps: both(side =>
				wing(of(MOTH.wings, side), side, [
					[1.42, 0.6, 0.17],
					[1.38, 0.3, 0.2],
					[1.15, 0.04, 0.2],
					[0.8, -0.1, 0.18]
				])
			),
			melt: 0.05
		},
		{
			cell: 0.03,
			colour: PAINT.cloak,
			look: {
				along: p => [Math.sign(p[0]), -0.6, 0],
				pick: ringed(
					[
						[1.02, PAINT.dark],
						[0.9, OWN.cream],
						[0.78, OWN.plum],
						[0.5, OWN.rose]
					],
					PAINT.cloak,
					p => {
						const x = Math.abs(p[0]) - 0.1
						const y = p[1] - 0.02
						return Math.hypot(x, y) + Math.sin(Math.atan2(y, x) * 17) * 0.02
					}
				),
				size: 0.12,
				strokes: 26,
				tilt: 0.05
			},
			lumps: both(side => [
				...wing(of(MOTH.lows, side), side, [
					[0.92, -0.42, 0.18],
					[0.72, -0.68, 0.17],
					[0.42, -0.7, 0.14]
				]),
				...way(
					of(MOTH.lows, side),
					[
						[side * 0.55, -0.72, 0],
						[side * 0.6, -1, 0],
						[side * 0.72, -1.2, 0.02]
					],
					[0.05, 0.02],
					{flat: [0, 0, 1], thin: 3}
				)
			]),
			melt: 0.05
		},
		// The veins of the wings.
		{
			cell: 0.024,
			colour: PAINT.dark,
			lumps: both(side =>
				Array.map(
					[
						[side * 1.36, 0.58, 0.012],
						[side * 1.3, 0.28, 0.012],
						[side * 1.05, 0.03, 0.012]
					] satisfies Vector[],
					end => rod(of(MOTH.wings, side), [0, 0, 0.012], end, 0.03, 0.008)
				)
			),
			melt: 0.01
		},
		{
			cell: 0.03,
			colour: PAINT.dark,
			look: {size: 0.1, strokes: 160, tilt: 0.26},
			lumps: [
				egg(MOTH.body, [0, 0.12, 0], [0.19, 0.27, 0.18]),
				egg(MOTH.body, [0, -0.06, 0.02], [0.17, 0.16, 0.15]),
				egg(MOTH.body, [0, 0, 0.2], [0.15, 0.15, 0.12], {cut: true, k: 0.04})
			],
			melt: 0.06
		},
		// Fur round the neck.
		{
			cell: 0.028,
			colour: OWN.cream,
			look: {
				along: p => [p[0], -0.6, p[2]],
				pick: p => (wild(p, 3) > 0.9 ? PAINT.skin : OWN.cream),
				size: 0.1,
				strokes: 420,
				tilt: 0.34
			},
			lumps: around(15, (angle, n) => {
				const x = Math.sin(angle)
				const z = Math.cos(angle)
				return [rod(MOTH.body, [x * 0.1, 0.36, z * 0.09], [x * 0.3, 0.24 - (n % 2) * 0.06, z * 0.27], 0.075, 0.025)]
			}),
			melt: 0.05
		},
		{
			cell: 0.026,
			colour: PAINT.gold,
			look: {pick: p => (Math.sin(p[1] * 48) > 0 ? PAINT.gold : PAINT.dark), size: 0.08, strokes: 130, tilt: 0.2},
			lumps: Array.makeBy(5, n =>
				egg(MOTH.tail, [0, -0.02 - n * 0.13, -n * 0.012], [0.155 - n * 0.022, 0.09, 0.15 - n * 0.022], {k: 0.015})
			),
			melt: 0.02
		},
		{
			cell: 0.018,
			colour: PAINT.bone,
			look: {size: 0.06, strokes: 60, tilt: 0.08},
			lumps: [
				egg(MOTH.head, [0, 0, 0.04], [0.155, 0.14, 0.14]),
				rod(MOTH.head, [0, -0.04, 0.13], [0, -0.17, 0.17], 0.065, 0.02),
				...both(side => [rod(MOTH.head, [side * 0.02, 0.07, 0.15], [side * 0.13, 0.12, 0.07], 0.024, 0.028)])
			],
			melt: 0.03
		},
		// Feelers with feathers.
		{
			cell: 0.018,
			colour: PAINT.gold,
			lumps: both(side => {
				const stem = Array.map(STEM, point => [side * point[0], point[1], point[2]] satisfies Vector)
				return [
					...way(MOTH.head, stem, [0.028, 0.008]),
					...around(13, (_, feather) => {
						const along = 0.35 + (feather / 12) * 2.5
						const n = Number.min(2, Math.floor(along))
						const from = stem[n] ?? [0, 0, 0]
						const p = add(from, sub(stem[Number.increment(n)] ?? from, from), along - n)
						const long = 0.17 * Math.sin((feather / 12) * 2.7 + 0.3) * (n > 1 ? 1 : 0.75)
						const lean = n > 1 ? 0.018 : 0.06
						return [
							rod(MOTH.head, p, add(p, [side * (0.05 + lean), -long, 0.02]), 0.014, 0.006),
							rod(MOTH.head, p, add(p, [side * (0.05 - lean), long, 0.02]), 0.014, 0.006)
						]
					})
				]
			}),
			melt: 0.006
		},
		{
			cell: 0.022,
			colour: PAINT.dark,
			look: {size: 0.06, strokes: 60, tilt: 0.2},
			lumps: both(side => [
				...way(
					of(MOTH.legs, side),
					[
						[0, 0, 0],
						[side * 0.1, -0.16, 0.1],
						[side * 0.06, -0.42, 0.04],
						[side * 0.12, -0.56, 0.1]
					],
					[0.035, 0.01]
				),
				...way(
					of(MOTH.legs, side),
					[
						[0, -0.05, -0.05],
						[side * 0.18, -0.24, 0],
						[side * 0.16, -0.52, -0.04]
					],
					[0.03, 0.009]
				)
			]),
			melt: 0.02
		},
		{
			cell: 0.022,
			colour: PAINT.gold,
			lumps: around(
				6,
				angle => {
					const x = Math.sin(angle)
					const y = Math.cos(angle)
					return way(
						MOTH.body,
						[
							[x * 0.19, y * 0.19, 0.08],
							[x * 0.2, y * 0.2, 0.2],
							[x * 0.11, y * 0.11, 0.29]
						],
						[0.034, 0.007]
					)
				},
				0.52
			),
			melt: 0.02
		},
		{...heart(MOTH.heart, 1.02), cell: 0.025}
	],
	pieces: {apart: 0.3, most: 58},
	rest: MOTH_REST,
	whole: [MOTH.head]
}))
