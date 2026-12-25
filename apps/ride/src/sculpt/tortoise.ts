// A hill on legs: moss and trees on its shell, and the heart in a crown of horn on top.
import {Array, Number} from 'effect'

import {PAINT, around, beast, both, heart, twice, way, wild} from './beast.ts'
import {egg, rod} from './clay.ts'

import {TORTOISE, TORTOISE_REST} from '#giants/tortoise.ts'
import type {Vector} from '#rig/space.ts'

const OWN = {bark: 13, clay: 11, hide: 15, leaf: 10, moss: 9, sand: 12} as const

// How high the shell is there.
function dome(x: number, z: number) {
	return 0.27 + 0.475 * Math.sqrt(Number.max(0, 1 - (x / 0.86) ** 2 - (z / 0.98) ** 2))
}

function plate(angle: number, out: number, size: number) {
	const x = Math.sin(angle) * out * 0.86
	const z = Math.cos(angle) * out * 0.98
	return [egg(TORTOISE.shell, [x * 0.9, dome(x, z) - 0.09, z * 0.9], [size, size * 0.62, size], {k: 0.012})]
}

const TREES = Array.map(
	[
		[-0.42, -0.34, 1],
		[0.48, -0.42, 0.85],
		[0.1, -0.68, 0.7],
		[-0.58, 0.18, 0.6]
	] satisfies Vector[],
	tree => ({size: tree[2], x: tree[0], y: dome(tree[0], tree[1]) - 0.02, z: tree[1]})
)

export const tortoiseClay = beast('tortoise', () => ({
	faces: [
		{
			bone: TORTOISE.head,
			marks: [
				...twice([
					{
						colour: PAINT.ink,
						lift: 0.006,
						points: [
							[0.062, 0.07],
							[0.1, 0.105],
							[0.17, 0.115],
							[0.195, 0.085],
							[0.15, 0.045],
							[0.1, 0.04]
						]
					},
					{
						colour: PAINT.eye,
						lift: 0.012,
						points: [
							[0.095, 0.075],
							[0.13, 0.095],
							[0.16, 0.085],
							[0.14, 0.058],
							[0.11, 0.055]
						]
					},
					{
						colour: PAINT.ink,
						lift: 0.017,
						points: [
							[0.122, 0.06],
							[0.13, 0.092],
							[0.139, 0.09],
							[0.136, 0.06]
						]
					},
					{
						colour: PAINT.heart,
						lift: 0.006,
						points: [
							[0.05, 0],
							[0.13, -0.045],
							[0.125, -0.06],
							[0.045, -0.02]
						]
					},
					{
						colour: PAINT.heart,
						lift: 0.006,
						points: [
							[0.04, -0.03],
							[0.1, -0.08],
							[0.092, -0.092],
							[0.036, -0.05]
						]
					}
				]),
				{
					colour: PAINT.heart,
					lift: 0.006,
					points: [
						[-0.02, 0.23],
						[0.02, 0.23],
						[0.032, 0.17],
						[0, 0.1],
						[-0.032, 0.17]
					]
				}
			],
			part: 6
		}
	],
	parts: [
		// The shell in plates, moss on top.
		{
			cell: 0.034,
			colour: OWN.clay,
			look: {
				along: p => [p[0], -0.5, p[2]],
				pick: p => {
					const moss = wild(p) + (1 - p[1]) * 1.1
					if (moss > 1.55) return OWN.moss
					if (moss > 0.75) return PAINT.cloak
					return moss < -1.15 ? OWN.sand : OWN.clay
				},
				size: 0.14,
				strokes: 46,
				tilt: 0.22
			},
			lumps: [
				egg(TORTOISE.shell, [0, 0.27, 0], [0.84, 0.455, 0.96]),
				...around(7, angle => plate(angle, 0.52, 0.27), 0.2),
				...around(12, angle => plate(angle, 0.86, 0.235)),
				egg(TORTOISE.shell, [0, 0.84, 0], [0.27, 0.2, 0.29], {cut: true, k: 0.05}),
				egg(TORTOISE.shell, [0, -0.1, 0], [1.2, 0.34, 1.3], {cut: true, k: 0.06})
			],
			melt: 0.05
		},
		// Its rim.
		{
			cell: 0.032,
			colour: PAINT.gold,
			look: {size: 0.09, strokes: 40, tilt: 0.14},
			lumps: around(20, (angle, n) => {
				const x = Math.sin(angle)
				const z = Math.cos(angle)
				const more = (n % 2) * 0.04
				return [rod(TORTOISE.shell, [x * 0.8, 0.27, z * 0.92], [x * (0.98 + more), 0.2, z * (1.1 + more)], 0.085, 0.03)]
			}),
			melt: 0.03
		},
		{
			cell: 0.06,
			colour: PAINT.dark,
			look: {size: 0.14, strokes: 20, tilt: 0.1},
			lumps: [egg(TORTOISE.shell, [0, 0.24, 0], [0.7, 0.16, 0.8])],
			melt: 0.05
		},
		{
			cell: 0.034,
			colour: OWN.hide,
			look: {pick: p => (wild(p) > 1.1 ? OWN.leaf : OWN.hide), size: 0.11, strokes: 60, tilt: 0.14},
			lumps: Array.flatMap(TORTOISE.legs, leg => [
				rod(leg, [0, 0.03, 0], [0, 0.4, 0], 0.19, 0.17),
				rod(leg, [0, 0.03, 0.04], [0, 0.03, 0.13], 0.15, 0.12)
			]),
			melt: 0.06
		},
		{
			cell: 0.026,
			colour: PAINT.gold,
			lumps: Array.flatMap(TORTOISE.legs, leg =>
				Array.map([-1, 0, 1], toe => rod(leg, [toe * 0.085, 0.05, 0.18], [toe * 0.12, 0.015, 0.3], 0.045, 0.01))
			),
			melt: 0.02
		},
		{
			cell: 0.03,
			colour: OWN.hide,
			look: {size: 0.09, strokes: 60, tilt: 0.12},
			lumps: [
				rod(TORTOISE.neck, [0, -0.05, 0], [0, 0.5, 0], 0.18, 0.13),
				...Array.map([0.04, 0.16, 0.28, 0.4], y =>
					egg(TORTOISE.neck, [0, y, 0], [0.185 - y * 0.1, 0.05, 0.185 - y * 0.1], {k: 0.03})
				),
				rod(TORTOISE.tail, [0, 0, 0], [0, -0.06, -0.3], 0.1, 0.01)
			],
			melt: 0.04
		},
		// An old face with a beak.
		{
			cell: 0.02,
			colour: PAINT.bone,
			look: {along: [0, -1, 0.2], size: 0.06, strokes: 60, tilt: 0.08},
			lumps: [
				egg(TORTOISE.head, [0, 0.06, 0.06], [0.2, 0.185, 0.23]),
				rod(TORTOISE.head, [0, 0.06, 0.2], [0, -0.05, 0.4], 0.12, 0.035),
				rod(TORTOISE.head, [0, 0.17, 0.1], [0, 0.06, 0.36], 0.05, 0.03, {k: 0.05}),
				...both(side => [
					rod(TORTOISE.head, [side * 0.05, 0.13, 0.27], [side * 0.21, 0.2, 0.1], 0.038, 0.045),
					rod(TORTOISE.head, [side * 0.2, 0.18, 0.08], [side * 0.3, 0.3, -0.1], 0.04, 0.012),
					egg(TORTOISE.head, [side * 0.13, 0.055, 0.235], [0.062, 0.05, 0.06], {cut: true, k: 0.04})
				])
			],
			melt: 0.03
		},
		// A beard of moss.
		{
			cell: 0.028,
			colour: OWN.moss,
			look: {along: [0, -1, -0.3], size: 0.08, strokes: 300, tilt: 0.3},
			lumps: [
				...around(9, angle => {
					const x = Math.sin(angle)
					const z = Math.cos(angle)
					return z > 0.2
						? []
						: [rod(TORTOISE.head, [x * 0.15, 0.06, -0.03], [x * 0.27, 0.02 - z * 0.1, -0.2], 0.06, 0.02)]
				}),
				rod(TORTOISE.head, [0, -0.08, 0.18], [0, -0.26, 0.2], 0.07, 0.02),
				...both(side => [rod(TORTOISE.head, [side * 0.06, -0.06, 0.14], [side * 0.09, -0.2, 0.14], 0.05, 0.015)])
			],
			melt: 0.04
		},
		// The crown round its heart.
		{
			cell: 0.026,
			colour: PAINT.gold,
			look: {size: 0.07, strokes: 60, tilt: 0.12},
			lumps: around(
				9,
				angle => {
					const x = Math.sin(angle)
					const z = Math.cos(angle)
					return way(
						TORTOISE.shell,
						[
							[x * 0.27, 0.6, z * 0.29],
							[x * 0.33, 0.76, z * 0.36],
							[x * 0.3, 0.95, z * 0.33],
							[x * 0.22, 1.04, z * 0.25]
						],
						[0.062, 0.008]
					)
				},
				0.35
			),
			melt: 0.03
		},
		{
			cell: 0.024,
			colour: OWN.bark,
			lumps: Array.map(TREES, tree =>
				rod(
					TORTOISE.shell,
					[tree.x, tree.y - 0.04, tree.z],
					[tree.x * 1.05, tree.y + 0.2 * tree.size, tree.z],
					0.03 * tree.size,
					0.02 * tree.size
				)
			),
			melt: 0.02
		},
		{
			cell: 0.034,
			colour: OWN.moss,
			look: {
				along: p => [p[0], -0.8, p[2]],
				pick: p => (wild(p) > 0.2 ? OWN.moss : OWN.leaf),
				size: 0.08,
				strokes: 160,
				tilt: 0.42
			},
			lumps: Array.flatMap(TREES, (tree, n) =>
				around(5, (angle, leaf) => [
					egg(
						TORTOISE.shell,
						[
							tree.x * 1.05 + Math.cos(angle + n) * 0.085 * tree.size,
							tree.y + (0.27 + (leaf % 2) * 0.07) * tree.size,
							tree.z + Math.sin(angle + n) * 0.085 * tree.size
						],
						[0.1 * tree.size, 0.085 * tree.size, 0.1 * tree.size]
					)
				])
			),
			melt: 0.03
		},
		{...heart(TORTOISE.heart, 1.35), cell: 0.028}
	],
	pieces: {apart: 0.3, most: 54},
	rest: TORTOISE_REST,
	whole: [TORTOISE.head]
}))
