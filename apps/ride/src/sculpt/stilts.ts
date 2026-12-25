// A long-legged one: four legs like trees, a ragged coat, and the heart in a lantern on a cord with flags.
import {Array, Number} from 'effect'

import {PAINT, around, beast, both, disc, heart, twice, way, wild} from './beast.ts'
import {egg, rod} from './clay.ts'

import {CORD, STILTS, STILTS_REST} from '#giants/stilts.ts'
import type {Vector} from '#rig/space.ts'

const OWN = {rose: 10, rust: 9, straw: 12, wine: 14} as const

export const stiltsClay = beast('stilts', () => ({
	faces: [
		{
			bone: STILTS.head,
			marks: [
				...twice([
					{colour: PAINT.ink, lift: 0.004, points: disc(12, 0.092, 0.078, 0.056, 0.05)},
					{colour: PAINT.eye, lift: 0.01, points: disc(10, 0.09, 0.078, 0.034, 0.032)},
					{colour: PAINT.ink, lift: 0.015, points: disc(8, 0.086, 0.078, 0.013, 0.022)},
					{
						colour: PAINT.heart,
						lift: 0.006,
						points: [
							[0.05, 0.01],
							[0.1, -0.02],
							[0.09, -0.045],
							[0.045, -0.015]
						]
					}
				]),
				{
					colour: PAINT.heart,
					lift: 0.006,
					points: [
						[-0.012, 0.2],
						[0.012, 0.2],
						[0.02, 0.13],
						[0, 0.06],
						[-0.02, 0.13]
					]
				}
			],
			part: 5
		}
	],
	parts: [
		// The coat, open below.
		{
			cell: 0.03,
			colour: PAINT.cloak,
			look: {pick: p => (wild(p, 2) > 1.2 ? OWN.rust : PAINT.cloak), size: 0.12, strokes: 110, tilt: 0.2},
			lumps: [
				egg(STILTS.body, [0, 0.02, 0], [0.3, 0.24, 0.34]),
				egg(STILTS.body, [0, 0.16, -0.12], [0.22, 0.18, 0.24]),
				...around(13, (angle, n) => {
					const x = Math.sin(angle)
					const z = Math.cos(angle)
					return [rod(STILTS.body, [x * 0.2, 0, z * 0.24], [x * 0.31, -0.34 - (n % 3) * 0.09, z * 0.34], 0.085, 0.025)]
				}),
				egg(STILTS.body, [0, -0.26, 0.02], [0.17, 0.2, 0.19], {cut: true, k: 0.05})
			],
			melt: 0.06
		},
		// A collar of straw.
		{
			cell: 0.03,
			colour: PAINT.gold,
			look: {along: p => [p[0], -0.4, p[2]], size: 0.1, strokes: 330, tilt: 0.34},
			lumps: around(15, (angle, n) => {
				const x = Math.sin(angle)
				const z = Math.cos(angle)
				return [
					rod(STILTS.body, [x * 0.12, 0.2, z * 0.14 - 0.04], [x * 0.36, 0.13 - (n % 2) * 0.07, z * 0.38], 0.08, 0.025)
				]
			}),
			melt: 0.04
		},
		// The legs, with bands.
		{
			cell: 0.03,
			colour: PAINT.dark,
			look: {
				along: [0.1, -1, 0.1],
				pick: p => {
					if (Math.sin(p[1] * 13) > 0.72) return OWN.straw
					return wild(p) > 1.2 ? PAINT.cloak : PAINT.dark
				},
				size: 0.09,
				strokes: 60,
				tilt: 0.12
			},
			lumps: Array.flatMap(STILTS.legs, leg => [
				rod(leg, [0, 0, 0], [0, 0.86, 0], 0.085, 0.055),
				rod(Number.increment(leg), [0, 0, 0], [0, 1.1, 0], 0.062, 0.05),
				rod(Number.increment(leg), [0, 1.1, 0], [0, 2.4, 0], 0.05, 0.034)
			]),
			melt: 0.03
		},
		// Knees and claws.
		{
			cell: 0.024,
			colour: PAINT.gold,
			look: {size: 0.06, strokes: 50, tilt: 0.14},
			lumps: Array.flatMap(STILTS.legs, leg => [
				egg(Number.increment(leg), [0, 0, 0], [0.1, 0.1, 0.1]),
				egg(Number.increment(leg), [0, 1.1, 0], [0.072, 0.075, 0.072]),
				...Array.map(
					[
						[-0.16, 2.44, 0.1],
						[0.16, 2.44, 0.1],
						[0, 2.44, 0.2],
						[0, 2.44, -0.13]
					] satisfies Vector[],
					claw => rod(Number.increment(leg), [0, 2.36, 0], claw, 0.045, 0.012)
				)
			]),
			melt: 0.03
		},
		// Tufts at the knees.
		{
			cell: 0.028,
			colour: OWN.rose,
			look: {along: [0, -1, 0], size: 0.09, strokes: 260, tilt: 0.3},
			lumps: Array.flatMap(STILTS.legs, leg =>
				around(7, angle => {
					const x = Math.sin(angle)
					const z = Math.cos(angle)
					return [rod(leg, [x * 0.05, 0.78, z * 0.05], [x * 0.14, 0.52, z * 0.14], 0.05, 0.015)]
				})
			),
			melt: 0.03
		},
		// A face like a wading bird.
		{
			cell: 0.018,
			colour: PAINT.bone,
			look: {along: [0, -0.6, 1], size: 0.06, strokes: 60, tilt: 0.08},
			lumps: [
				egg(STILTS.head, [0, 0.05, 0.06], [0.15, 0.155, 0.16]),
				rod(STILTS.head, [0, 0.04, 0.14], [0, -0.1, 0.42], 0.085, 0.045),
				rod(STILTS.head, [0, -0.1, 0.42], [0, -0.32, 0.6], 0.045, 0.008),
				rod(STILTS.head, [0, 0.15, 0.14], [0, 0, 0.36], 0.035, 0.025, {k: 0.04}),
				...both(side => [
					egg(STILTS.head, [side * 0.1, 0.075, 0.15], [0.062, 0.062, 0.05], {cut: true, k: 0.03}),
					rod(STILTS.head, [side * 0.03, 0.15, 0.18], [side * 0.17, 0.15, 0.04], 0.03, 0.035)
				])
			],
			melt: 0.03
		},
		{
			cell: 0.022,
			colour: PAINT.gold,
			look: {along: [0, 0.3, -1], size: 0.07, strokes: 80, tilt: 0.2},
			lumps: Array.flatMap(
				[
					[0, 0.36, -0.3],
					[-0.1, 0.3, -0.34],
					[0.1, 0.3, -0.34],
					[0, 0.24, -0.42]
				] satisfies Vector[],
				(end, n) =>
					way(STILTS.head, [[end[0] * 0.4, 0.15, -0.02], [end[0] * 0.8, 0.27 - n * 0.02, -0.14], end], [0.04, 0.008])
			),
			melt: 0.02
		},
		// The cord with its knots and flags.
		{
			cell: 0.018,
			colour: OWN.straw,
			lumps: [
				rod(STILTS.cord, [0, 0, 0], [0, CORD - 0.1, 0], 0.02),
				...Array.map([0.12, 0.42, 0.85, 1.28], y => egg(STILTS.cord, [0, y, 0], [0.034, 0.034, 0.034]))
			],
			melt: 0.01
		},
		{
			cell: 0.018,
			colour: OWN.rose,
			look: {
				pick: p =>
					[OWN.rose, OWN.wine, OWN.straw, PAINT.gold][Math.abs(Math.floor(p[1] * 5 + (p[0] > 0 ? 1 : 0))) % 4] ??
					OWN.rose
			},
			lumps: Array.map([0.3, 0.52, 0.74, 0.96, 1.18, 1.36], (y, n) => {
				const side = n % 2 === 0 ? -1 : 1
				return rod(STILTS.cord, [side * 0.02, y, 0], [side * 0.13, y + 0.05, 0], 0.05, 0.018, {
					flat: [0, 0, 1],
					thin: 4
				})
			}),
			melt: 0.004
		},
		// The lantern.
		{
			cell: 0.02,
			colour: PAINT.gold,
			look: {size: 0.05, strokes: 40, tilt: 0.1},
			lumps: [
				egg(STILTS.heart, [0, 0.2, 0], [0.1, 0.045, 0.1]),
				rod(STILTS.heart, [0, 0.2, 0], [0, 0.3, 0], 0.035, 0.02),
				...around(
					6,
					angle => {
						const x = Math.sin(angle)
						const z = Math.cos(angle)
						return way(
							STILTS.heart,
							[
								[x * 0.07, 0.2, z * 0.07],
								[x * 0.21, 0.06, z * 0.21],
								[x * 0.19, -0.13, z * 0.19],
								[x * 0.09, -0.22, z * 0.09]
							],
							[0.03, 0.008]
						)
					},
					0.5
				)
			],
			melt: 0.02
		},
		{...heart(STILTS.heart, 1.05), cell: 0.024}
	],
	pieces: {apart: 0.24, most: 56},
	rest: STILTS_REST,
	whole: [STILTS.head]
}))
