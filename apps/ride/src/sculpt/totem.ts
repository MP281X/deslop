// Heads of stone and wood upon each other: a toad, an angry one, a cage with the heart, an owl, and a white mask with feathers on top.
import {Array} from 'effect'

import {PAINT, around, beast, both, disc, heart, twice, way, wild} from './beast.ts'
import {egg, rod} from './clay.ts'

import {TOTEM, TOTEM_REST} from '#giants/totem.ts'

const OWN = {moss: 9, rust: 10, sand: 12, sea: 14} as const

// From below.
const [toad, angry, owl, mask] = TOTEM.heads

// The rough block a head is cut from.
function block(bone: number, wide = 0.35, deep = 0.32) {
	return [
		rod(bone, [0, -0.09, 0], [0, 0.09, 0], 0.115, 0.115, {k: 0.1}),
		egg(bone, [0, 0, 0], [wide, 0.205, deep]),
		...around(6, angle => [
			egg(bone, [Math.sin(angle) * wide * 0.55, 0, Math.cos(angle) * deep * 0.55], [0.17, 0.19, 0.17])
		])
	]
}

function stone(colour: number, patches: number) {
	return {
		pick: (p: readonly [number, number, number]) => (wild(p, 1.9) > 1.35 ? patches : colour),
		size: 0.11,
		strokes: 60,
		tilt: 0.12
	}
}

// Straw between two heads.
function collar(bone: number, y: number, wide: number, count = 17) {
	return around(count, (angle, n) => {
		const x = Math.sin(angle) * wide
		const z = Math.cos(angle) * wide
		return [rod(bone, [x * 0.75, y + 0.03, z * 0.72], [x * 1.12, y - 0.045 - (n % 2) * 0.03, z * 1.05], 0.05, 0.016)]
	})
}

function arm(bone: number, side: number, y: number, long: number) {
	const x = side * (0.6 + long)
	const up = y + 0.22 + long
	return [
		...way(
			bone,
			[
				[side * 0.3, y, 0.02],
				[side * 0.52, y + 0.05, 0.08],
				[x, up, 0.12]
			],
			[0.05, 0.028]
		),
		...Array.map([-0.12, 0, 0.12], finger =>
			rod(bone, [x, up, 0.12], [x + finger + side * 0.03, up + 0.14, 0.16], 0.026, 0.008)
		)
	]
}

export const totemClay = beast('totem', () => ({
	faces: [
		{
			bone: mask,
			marks: [
				...twice([
					{
						colour: PAINT.ink,
						lift: 0.006,
						points: [
							[0.05, -0.015],
							[0.09, 0.03],
							[0.17, 0.055],
							[0.2, 0.03],
							[0.15, -0.025],
							[0.09, -0.035]
						]
					},
					{
						colour: PAINT.eye,
						lift: 0.012,
						points: [
							[0.09, 0],
							[0.12, 0.022],
							[0.155, 0.02],
							[0.135, -0.012],
							[0.105, -0.018]
						]
					},
					{
						colour: PAINT.heart,
						lift: 0.006,
						points: [
							[0.05, -0.08],
							[0.11, -0.05],
							[0.112, -0.066],
							[0.052, -0.1]
						]
					},
					{
						colour: PAINT.heart,
						lift: 0.006,
						points: [
							[0.045, -0.12],
							[0.095, -0.09],
							[0.096, -0.106],
							[0.046, -0.14]
						]
					}
				]),
				{
					colour: PAINT.heart,
					lift: 0.006,
					points: [
						[-0.016, 0.2],
						[0.016, 0.2],
						[0.026, 0.12],
						[0, 0.03],
						[-0.026, 0.12]
					]
				}
			],
			part: 9
		},
		{
			bone: owl,
			marks: twice([
				{colour: PAINT.ink, lift: 0.004, points: disc(14, 0.13, 0.035, 0.07)},
				{colour: PAINT.eye, lift: 0.01, points: disc(12, 0.13, 0.035, 0.05)},
				{colour: PAINT.ink, lift: 0.016, points: disc(10, 0.128, 0.035, 0.024, 0.026)}
			]),
			part: 7
		},
		{
			bone: toad,
			marks: twice([
				{
					colour: PAINT.ink,
					lift: 0.006,
					points: [
						[0.15, 0.165],
						[0.2, 0.182],
						[0.25, 0.165],
						[0.2, 0.15]
					]
				}
			]),
			part: 1
		},
		{
			bone: angry,
			marks: twice([
				{
					colour: PAINT.ink,
					lift: 0.006,
					points: [
						[0.09, 0.03],
						[0.14, 0.055],
						[0.21, 0.07],
						[0.2, 0.03],
						[0.14, 0.012]
					]
				},
				{
					colour: PAINT.eye,
					lift: 0.012,
					points: [
						[0.125, 0.032],
						[0.15, 0.048],
						[0.18, 0.05],
						[0.165, 0.028]
					]
				},
				{
					colour: OWN.sand,
					lift: 0.006,
					points: [
						[0.23, -0.04],
						[0.29, -0.02],
						[0.29, -0.045],
						[0.23, -0.07]
					]
				}
			]),
			part: 2
		}
	],
	parts: [
		// The toad: a broad mouth with teeth.
		{
			cell: 0.03,
			colour: OWN.sea,
			look: stone(OWN.sea, OWN.moss),
			lumps: [
				...block(toad, 0.4, 0.36),
				...both(side => [
					egg(toad, [side * 0.2, 0.15, 0.2], [0.1, 0.09, 0.1]),
					egg(toad, [side * 0.28, -0.14, 0.2], [0.16, 0.08, 0.2])
				]),
				rod(toad, [-0.24, -0.035, 0.36], [0.24, -0.035, 0.36], 0.042, 0.042, {cut: true, k: 0.03})
			],
			melt: 0.05
		},
		{
			cell: 0.018,
			colour: PAINT.bone,
			lumps: [
				...Array.map([-0.2, -0.12, -0.04, 0.04, 0.12, 0.2], x =>
					rod(toad, [x, -0.01, 0.33 - x * x], [x, -0.055, 0.35 - x * x], 0.024, 0.01)
				),
				...both(side => [egg(toad, [side * 0.2, 0.165, 0.265], [0.062, 0.06, 0.05])])
			],
			melt: 0.01
		},
		// The angry one: a roof of a brow, a nose, tusks.
		{
			cell: 0.028,
			colour: PAINT.cloak,
			look: stone(PAINT.cloak, OWN.rust),
			lumps: [
				...block(angry),
				...both(side => [rod(angry, [side * 0.26, 0.13, 0.26], [0, 0.06, 0.33], 0.055, 0.06)]),
				rod(angry, [0, 0.06, 0.32], [0, -0.05, 0.4], 0.05, 0.075),
				...both(side => [
					egg(angry, [side * 0.15, 0.03, 0.31], [0.07, 0.04, 0.05], {cut: true, k: 0.03}),
					egg(angry, [side * 0.35, 0.04, 0], [0.05, 0.1, 0.07])
				]),
				egg(angry, [0, -0.12, 0.33], [0.17, 0.035, 0.08], {cut: true, k: 0.02})
			],
			melt: 0.04
		},
		{
			cell: 0.018,
			colour: PAINT.bone,
			lumps: both(side =>
				way(
					angry,
					[
						[side * 0.12, -0.13, 0.32],
						[side * 0.16, -0.06, 0.4],
						[side * 0.15, 0.03, 0.41]
					],
					[0.032, 0.008]
				)
			),
			melt: 0.01
		},
		// The cage: two plates of wood, bars between them.
		{
			cell: 0.028,
			colour: PAINT.dark,
			look: {along: p => [p[0], 0, p[2]], size: 0.09, strokes: 60, tilt: 0.14},
			lumps: both(side => [
				egg(TOTEM.cage, [0, side * 0.168, 0], [0.35, 0.036, 0.335]),
				...around(12, angle => [
					egg(TOTEM.cage, [Math.sin(angle) * 0.29, side * 0.168, Math.cos(angle) * 0.275], [0.075, 0.034, 0.075])
				])
			]),
			melt: 0.02
		},
		{
			cell: 0.022,
			colour: PAINT.gold,
			look: {size: 0.06, strokes: 40, tilt: 0.1},
			lumps: around(
				8,
				angle => {
					const x = Math.sin(angle)
					const z = Math.cos(angle)
					return way(
						TOTEM.cage,
						[
							[x * 0.29, -0.16, z * 0.28],
							[x * 0.37, 0, z * 0.37],
							[x * 0.29, 0.16, z * 0.28]
						],
						[0.03, 0.022]
					)
				},
				0.39
			),
			melt: 0.015
		},
		// The owl: two discs, a beak, ears.
		{
			cell: 0.028,
			colour: PAINT.skin,
			look: stone(PAINT.skin, OWN.moss),
			lumps: [
				...block(owl),
				...both(side => [
					egg(owl, [side * 0.14, 0.03, 0.26], [0.16, 0.15, 0.08]),
					rod(owl, [side * 0.2, 0.13, 0.12], [side * 0.36, 0.3, 0.06], 0.07, 0.012)
				])
			],
			melt: 0.03
		},
		{
			cell: 0.022,
			colour: OWN.sand,
			look: {along: p => [p[0], p[1] - 1.35, 0], size: 0.06, strokes: 60, tilt: 0.12},
			lumps: both(side => [egg(owl, [side * 0.135, 0.03, 0.3], [0.125, 0.12, 0.055])]),
			melt: 0.01
		},
		{
			cell: 0.022,
			colour: PAINT.dark,
			look: {size: 0.06, strokes: 50, tilt: 0.14},
			lumps: [
				rod(owl, [0, 0.05, 0.33], [0, -0.09, 0.4], 0.045, 0.01),
				...arm(owl, -1, 0, 0.02),
				...arm(angry, 1, -0.02, 0.06)
			],
			melt: 0.02
		},
		// The white mask.
		{
			cell: 0.02,
			colour: PAINT.bone,
			look: {size: 0.06, strokes: 60, tilt: 0.08},
			lumps: [
				egg(mask, [0, 0, 0.02], [0.27, 0.215, 0.24]),
				rod(mask, [0, -0.02, 0.18], [0, -0.2, 0.3], 0.13, 0.04),
				rod(mask, [0, 0.16, 0.2], [0, -0.08, 0.31], 0.035, 0.035, {k: 0.05}),
				...both(side => [
					rod(mask, [side * 0.04, 0.07, 0.26], [side * 0.27, 0.16, 0.08], 0.04, 0.045),
					egg(mask, [side * 0.13, 0, 0.26], [0.065, 0.06, 0.05], {cut: true, k: 0.04})
				])
			],
			melt: 0.03
		},
		// Its feathers.
		{
			cell: 0.024,
			colour: PAINT.gold,
			look: {
				along: [0, 1, 0],
				pick: p => {
					if (p[1] > 2.23) return OWN.rust
					return p[1] > 2.12 ? OWN.sand : PAINT.skin
				},
				size: 0.08,
				strokes: 110,
				tilt: 0.16
			},
			lumps: Array.flatten(
				Array.makeBy(9, n => {
					const side = Math.sin((n / 8 - 0.5) * 2.3)
					const long = 0.62 - Math.abs(side) * 0.2
					return way(
						mask,
						[
							[side * 0.16, 0.14, -0.04],
							[side * 0.34, 0.14 + long * 0.5, -0.1],
							[side * 0.5, 0.14 + long, -0.16]
						],
						[0.05, 0.03],
						{flat: [0, 0, 1], thin: 2.4}
					)
				})
			),
			melt: 0.012
		},
		{
			cell: 0.03,
			colour: PAINT.gold,
			look: {along: p => [p[0], -0.7, p[2]], size: 0.08, strokes: 210, tilt: 0.3},
			lumps: [
				...collar(mask, -0.12, 0.31),
				...collar(angry, -0.13, 0.33),
				...collar(owl, -0.13, 0.33),
				...collar(toad, 0.16, 0.24, 11)
			],
			melt: 0.03
		},
		// The heart, with something behind it so one does not look through the cage.
		{
			...heart(TOTEM.heart, 1.12, [0, -0.02, -0.02], [egg(TOTEM.heart, [0, 0, -0.13], [0.22, 0.155, 0.17])]),
			cell: 0.028
		}
	],
	pieces: {apart: 0.2, most: 26},
	rest: TOTEM_REST,
	whole: TOTEM.heads
}))
