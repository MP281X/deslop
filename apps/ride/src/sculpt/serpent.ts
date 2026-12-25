// The bones of a feathered serpent: ribs one flies through, and a skull with the heart between its jaws.
import {Array, Number} from 'effect'

import {PAINT, around, beast, both, heart, twice, way, wild} from './beast.ts'
import {egg, rod} from './clay.ts'

import {RIBS, SERPENT, SERPENT_REST} from '#giants/serpent.ts'
import type {Vector} from '#rig/space.ts'

const OWN = {fern: 9, tooth: 12} as const

const BACK = Array.makeBy(RIBS, rib => {
	// It is thickest in the middle.
	const size = 0.82 + 0.2 * Math.sin((rib / Number.decrement(RIBS)) * 2.4)
	return {
		bone: SERPENT.rib + rib,
		isLast: rib === Number.decrement(RIBS),
		// Its two halves, from the back down.
		sides: both(side => [
			Array.map(
				[0.1, 0.55, 1.05, 1.55, 2.05, 2.5],
				angle =>
					[
						side * Math.sin(angle) * 0.285 * size,
						Math.cos(angle) * 0.27 * size,
						-Math.sin(angle) * 0.05
					] satisfies Vector
			)
		]),
		size
	}
})

export const serpentClay = beast('serpent', () => ({
	faces: [
		{
			bone: SERPENT.skull,
			marks: [
				...twice([
					{
						colour: PAINT.ink,
						lift: 0.006,
						points: [
							[0.08, 0.2],
							[0.11, 0.26],
							[0.2, 0.3],
							[0.25, 0.27],
							[0.2, 0.21],
							[0.13, 0.185]
						]
					},
					{
						colour: PAINT.eye,
						lift: 0.012,
						points: [
							[0.125, 0.225],
							[0.155, 0.258],
							[0.195, 0.262],
							[0.175, 0.222]
						]
					},
					{
						colour: PAINT.ink,
						lift: 0.017,
						points: [
							[0.152, 0.22],
							[0.158, 0.258],
							[0.168, 0.258],
							[0.165, 0.22]
						]
					},
					{
						colour: PAINT.ink,
						lift: 0.006,
						points: [
							[0.03, 0.245],
							[0.055, 0.26],
							[0.06, 0.235],
							[0.036, 0.225]
						]
					}
				]),
				{
					colour: PAINT.heart,
					lift: 0.006,
					points: [
						[-0.02, 0.4],
						[0.02, 0.4],
						[0.034, 0.34],
						[0, 0.29],
						[-0.034, 0.34]
					]
				}
			],
			part: 4
		}
	],
	parts: [
		{
			cell: 0.026,
			colour: PAINT.bone,
			look: {pick: p => (wild(p, 2) > 1.4 ? PAINT.skin : PAINT.bone), size: 0.07, strokes: 40, tilt: 0.1},
			lumps: Array.flatMap(BACK, rib => [
				...Array.flatMap(rib.sides, side => way(rib.bone, side, [0.046 * rib.size, 0.012])),
				egg(rib.bone, [0, 0.275 * rib.size, 0], [0.07, 0.065, 0.1])
			]),
			melt: 0.03
		},
		{
			cell: 0.03,
			colour: PAINT.skin,
			look: {size: 0.07, strokes: 30, tilt: 0.1},
			lumps: Array.map(BACK, rib =>
				rod(rib.bone, [0, 0.285 * rib.size, 0], [0, 0.285 * rib.size, rib.isLast ? -0.2 : -0.3], 0.042, 0.034)
			),
			melt: 0.03
		},
		{
			cell: 0.028,
			colour: PAINT.gold,
			look: {along: [0, 1, 0.3], size: 0.08, strokes: 60, tilt: 0.14},
			lumps: Array.flatMap(BACK, rib =>
				way(
					rib.bone,
					[
						[0, 0.3 * rib.size, 0.02],
						[0, 0.43 * rib.size, 0],
						[0, 0.56 * rib.size, 0.1]
					],
					[0.05 * rib.size, 0.008]
				)
			),
			melt: 0.03
		},
		// Feathers along the back.
		{
			cell: 0.034,
			colour: PAINT.cloak,
			look: {
				along: p => [p[0] * 3, -0.8, 0.5],
				pick: p => {
					const patch = wild(p, 1.7)
					if (patch > 0.9) return OWN.fern
					return patch < -1.3 ? PAINT.dark : PAINT.cloak
				},
				size: 0.12,
				strokes: 190,
				tilt: 0.3
			},
			lumps: Array.flatMap(BACK, rib =>
				both(side => [
					rod(rib.bone, [side * 0.05, 0.3 * rib.size, -0.02], [side * 0.21, 0.24 * rib.size, -0.02], 0.07, 0.04),
					rod(rib.bone, [side * 0.2, 0.24 * rib.size, -0.02], [side * 0.3, 0.08 * rib.size, 0.02], 0.045, 0.015)
				])
			),
			melt: 0.05
		},
		{
			cell: 0.021,
			colour: PAINT.bone,
			look: {along: [0, -0.3, 1], size: 0.07, strokes: 60, tilt: 0.08},
			lumps: [
				egg(SERPENT.skull, [0, 0.2, -0.02], [0.27, 0.18, 0.28]),
				rod(SERPENT.skull, [0, 0.19, 0.14], [0, 0.19, 0.5], 0.17, 0.1),
				egg(SERPENT.skull, [0, 0.21, 0.52], [0.12, 0.08, 0.09]),
				rod(SERPENT.skull, [0, 0.36, 0.05], [0, 0.27, 0.5], 0.05, 0.04, {k: 0.05}),
				...both(side => [
					rod(SERPENT.skull, [side * 0.08, 0.31, 0.3], [side * 0.27, 0.37, 0.02], 0.055, 0.06),
					egg(SERPENT.skull, [side * 0.19, 0.25, 0.22], [0.075, 0.06, 0.09], {cut: true, k: 0.04}),
					rod(SERPENT.skull, [side * 0.24, 0.16, 0], [side * 0.3, -0.06, 0.02], 0.07, 0.04)
				]),
				egg(SERPENT.skull, [0, -0.02, 0.2], [0.18, 0.13, 0.42], {cut: true, k: 0.05})
			],
			melt: 0.03
		},
		{
			cell: 0.024,
			colour: PAINT.bone,
			look: {along: [0, 0, 1], size: 0.07, strokes: 50, tilt: 0.1},
			lumps: [
				rod(SERPENT.jaw, [0, -0.09, 0.02], [0, -0.1, 0.52], 0.15, 0.075, {flat: [0, 1, 0], thin: 2}),
				...both(side => [rod(SERPENT.jaw, [side * 0.2, 0.02, -0.04], [side * 0.1, -0.08, 0.4], 0.055, 0.045)]),
				egg(SERPENT.jaw, [0, -0.01, 0.2], [0.09, 0.07, 0.26], {cut: true, k: 0.04})
			],
			melt: 0.04
		},
		{
			cell: 0.018,
			colour: OWN.tooth,
			lumps: both(side => [
				rod(SERPENT.skull, [side * 0.1, 0.13, 0.47], [side * 0.1, -0.04, 0.5], 0.034, 0.006),
				rod(SERPENT.skull, [side * 0.15, 0.12, 0.33], [side * 0.15, 0.02, 0.34], 0.026, 0.006),
				rod(SERPENT.skull, [side * 0.18, 0.1, 0.2], [side * 0.18, 0.02, 0.21], 0.022, 0.006),
				rod(SERPENT.jaw, [side * 0.08, -0.06, 0.47], [side * 0.085, 0.08, 0.49], 0.03, 0.006),
				rod(SERPENT.jaw, [side * 0.12, -0.05, 0.31], [side * 0.125, 0.04, 0.32], 0.024, 0.006)
			]),
			melt: 0.008
		},
		// Horns.
		{
			cell: 0.024,
			colour: PAINT.gold,
			look: {size: 0.07, strokes: 60, tilt: 0.12},
			lumps: both(side => [
				...way(
					SERPENT.skull,
					[
						[side * 0.18, 0.34, -0.06],
						[side * 0.36, 0.5, -0.16],
						[side * 0.42, 0.72, -0.1],
						[side * 0.34, 0.9, 0.02]
					],
					[0.07, 0.01]
				),
				...way(
					SERPENT.skull,
					[
						[side * 0.25, 0.24, -0.1],
						[side * 0.46, 0.27, -0.2],
						[side * 0.6, 0.38, -0.12]
					],
					[0.05, 0.008]
				)
			]),
			melt: 0.025
		},
		// A ruff of feathers, and a beard.
		{
			cell: 0.03,
			colour: PAINT.cloak,
			look: {
				along: p => [p[0] * 2, p[1] - 0.5, -1],
				pick: p => (wild(p, 2) > 0.8 ? OWN.fern : PAINT.cloak),
				size: 0.11,
				strokes: 240,
				tilt: 0.3
			},
			lumps: [
				...around(11, (_, n) => {
					const angle = (n / 10 - 0.5) * 3.6
					const x = Math.sin(angle)
					const y = Math.cos(angle)
					return [rod(SERPENT.skull, [x * 0.22, 0.2 + y * 0.14, -0.16], [x * 0.46, 0.22 + y * 0.26, -0.34], 0.08, 0.02)]
				}),
				...Array.map([-0.09, 0, 0.09], x =>
					rod(SERPENT.jaw, [x, -0.14, 0.36], [x * 1.4, Math.abs(x) - 0.36, 0.34], 0.045, 0.01)
				)
			],
			melt: 0.04
		},
		{...heart(SERPENT.heart, 1), cell: 0.026}
	],
	pieces: {apart: 0.17, each: bone => (bone < RIBS ? 3 : 16), most: 58},
	rest: SERPENT_REST,
	whole: [SERPENT.skull]
}))
