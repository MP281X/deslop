// The giant: a mask with antlers over an empty cloak that stands open below, a heart where the chest would be, and its rubble chunks.
import {Array} from 'effect'

import {PAINT, beast, heart, twice} from './beast.ts'
import type {Mark} from './beast.ts'
import {egg, rod} from './clay.ts'
import type {PlanePoint} from './clay.ts'

import {GIANT_BONES, GIANT_POSES, giantFrames} from '#rig/poses.ts'
import type {Vector} from '#rig/space.ts'

function clawLumps(bone: number, side: number) {
	const fingers = Array.flatMap(
		[
			[-0.078, 0.2, -0.28],
			[-0.026, 0.25, -0.08],
			[0.028, 0.24, 0.1],
			[0.078, 0.18, 0.3]
		] as const,
		finger => {
			const z = finger[0]
			const l = finger[1]
			const w = finger[2]
			const base: Vector = [0, 0.16, z]
			const mid: Vector = [0.015, 0.16 + l * 0.5, z + w * l * 0.5]
			const tip: Vector = [0.075, 0.16 + l * 0.92, z + w * l * 0.85]
			return [
				rod(bone, base, mid, 0.036, 0.031),
				egg(bone, mid, [0.037, 0.037, 0.037]),
				rod(bone, mid, tip, 0.031, 0.013)
			]
		}
	)
	return [
		egg(bone, [0, 0.09, 0], [0.05, 0.1, 0.095]),
		...fingers,
		rod(bone, [0.01, 0.05, side * 0.07], [0.04, 0.13, side * 0.165], 0.042, 0.034),
		rod(bone, [0.04, 0.13, side * 0.165], [0.085, 0.22, side * 0.18], 0.033, 0.013)
	]
}

// The painted face: slits of ink with a coal in each, a red stripe, three marks on each cheek.
const FACE = [
	...twice([
		{
			colour: PAINT.ink,
			lift: 0.006,
			points: [
				[0.028, 0.165],
				[0.05, 0.2],
				[0.09, 0.232],
				[0.148, 0.268],
				[0.142, 0.225],
				[0.118, 0.182],
				[0.08, 0.155],
				[0.05, 0.15]
			]
		},
		{
			colour: PAINT.eye,
			lift: 0.012,
			points: [
				[0.062, 0.186],
				[0.08, 0.2],
				[0.104, 0.214],
				[0.112, 0.2],
				[0.098, 0.18],
				[0.078, 0.172]
			]
		},
		{
			colour: PAINT.ink,
			lift: 0.017,
			points: [
				[0.08, 0.182],
				[0.088, 0.2],
				[0.096, 0.202],
				[0.094, 0.183]
			]
		},
		...Array.map([0.1, 0.06, 0.022], (y, n) => ({
			colour: PAINT.heart,
			lift: 0.006,
			points: [
				[0.05 - n * 0.006, y - 0.012],
				[0.088 - n * 0.012, y + 0.018],
				[0.092 - n * 0.012, y + 0.008],
				[0.054 - n * 0.006, y - 0.024]
			] satisfies PlanePoint[]
		}))
	]),
	{
		colour: PAINT.heart,
		lift: 0.006,
		points: [
			[-0.012, 0.42],
			[0.013, 0.425],
			[0.02, 0.33],
			[0.004, 0.24],
			[-0.018, 0.33]
		]
	}
] satisfies readonly Mark[]

export const antlersClay = beast('antlers', () => {
	const folds = Array.makeBy(15, i => {
		const a = 0.52 + (i / 14) * (6.283 - 1.04)
		const x = Math.sin(a)
		const z = Math.cos(a)
		const odd = i % 2
		const w = 0.58 + odd * 0.09
		return rod(
			x < 0 ? GIANT_BONES.left : GIANT_BONES.right,
			[x * 0.27, 1.32, z * 0.2],
			[x * w * 1.05, -0.12, z * w * 0.8],
			0.06,
			odd === 1 ? 0.125 : 0.085
		)
	})
	const cloak = [
		rod(GIANT_BONES.body, [0, 0.86, -0.05], [0, 1.18, -0.02], 0.36, 0.3),
		rod(GIANT_BONES.chest, [-0.36, 0.26, 0], [0.36, 0.26, 0], 0.2),
		egg(GIANT_BONES.chest, [0, 0.12, 0.1], [0.34, 0.34, 0.27]),
		rod(GIANT_BONES.armL, [0, -0.02, 0], [0, 0.5, 0], 0.2, 0.15),
		rod(GIANT_BONES.foreL, [0, 0, 0], [0, 0.3, 0], 0.15, 0.2),
		rod(GIANT_BONES.armR, [0, -0.02, 0], [0, 0.5, 0], 0.2, 0.15),
		rod(GIANT_BONES.foreR, [0, 0, 0], [0, 0.3, 0], 0.15, 0.2),
		...folds,
		rod(GIANT_BONES.body, [0, -0.3, 0], [0, 0.42, 0], 0.22, 0.2, {cut: true, k: 0.05}),
		rod(GIANT_BONES.body, [0, -0.3, 0.9], [0, 0.4, 0.9], 0.3, 0.17, {cut: true, k: 0.05}),
		rod(GIANT_BONES.body, [0, 0.1, 1], [0, 0.1, -1], 0.34, 0.34, {cut: true, k: 0.06}),
		egg(GIANT_BONES.chest, [0, -0.02, 0.42], [0.2, 0.2, 0.16], {cut: true, k: 0.06}),
		rod(GIANT_BONES.foreL, [0, 0.3, 0], [0, 0.56, 0], 0.13, 0.19, {cut: true, k: 0.02}),
		rod(GIANT_BONES.foreR, [0, 0.3, 0], [0, 0.56, 0], 0.13, 0.19, {cut: true, k: 0.02})
	]
	const mask = [
		egg(GIANT_BONES.head, [0, 0.3, -0.01], [0.168, 0.17, 0.155]),
		rod(GIANT_BONES.head, [0, 0.22, 0.09], [0, -0.17, 0.2], 0.115, 0.022),
		rod(GIANT_BONES.head, [0, 0.4, 0.13], [0, 0, 0.215], 0.03, 0.03, {k: 0.05}),
		...Array.flatMap([-1, 1], s => [
			rod(GIANT_BONES.head, [s * 0.03, 0.235, 0.185], [s * 0.185, 0.345, 0.055], 0.027, 0.034),
			rod(GIANT_BONES.head, [s * 0.15, 0.2, 0.06], [s * 0.07, 0.06, 0.13], 0.05, 0.03),
			egg(GIANT_BONES.head, [s * 0.098, 0.035, 0.19], [0.05, 0.085, 0.05], {cut: true, k: 0.05})
		])
	]
	const mane = [
		...Array.makeBy(13, i => {
			const a = -2.55 + (i / 12) * 5.1
			const x = Math.sin(a)
			const z = Math.cos(a)
			const front = Math.abs(a) < 0.5 ? 0.1 : 0
			return rod(
				GIANT_BONES.chest,
				[x * 0.3, 0.5 - front * 0.5, z * 0.23 + 0.02],
				[x * 0.56, 0.36 - front * 1.6 - (i % 2) * 0.05, z * 0.42 + 0.02],
				0.09,
				0.035
			)
		}),
		rod(GIANT_BONES.chest, [-0.3, 0.48, -0.05], [0.3, 0.48, -0.05], 0.13)
	]
	const antlerLumps = Array.flatMap([-1, 1], s => [
		rod(GIANT_BONES.head, [s * 0.1, 0.4, -0.02], [s * 0.3, 0.6, -0.06], 0.055, 0.042),
		rod(GIANT_BONES.head, [s * 0.3, 0.6, -0.06], [s * 0.36, 0.86, 0], 0.042, 0.03),
		rod(GIANT_BONES.head, [s * 0.36, 0.86, 0], [s * 0.28, 1.06, 0.07], 0.03, 0.008),
		rod(GIANT_BONES.head, [s * 0.29, 0.59, -0.06], [s * 0.54, 0.7, -0.02], 0.036, 0.026),
		rod(GIANT_BONES.head, [s * 0.54, 0.7, -0.02], [s * 0.66, 0.9, 0.05], 0.026, 0.007),
		rod(GIANT_BONES.head, [s * 0.34, 0.76, -0.02], [s * 0.5, 0.98, 0.02], 0.028, 0.007),
		rod(GIANT_BONES.head, [s * 0.22, 0.52, -0.05], [s * 0.2, 0.7, 0.05], 0.03, 0.007)
	])
	const cage = Array.flatMap([0, 1, 2, 3, 4, 5, 6], i => {
		const a = 0.45 + (i / 7) * 6.283
		const c = Math.cos(a)
		const q = Math.sin(a)
		return [
			rod(GIANT_BONES.chest, [c * 0.3, -0.02 + q * 0.3, 0.2], [c * 0.225, -0.02 + q * 0.235, 0.46], 0.05, 0.03),
			rod(GIANT_BONES.chest, [c * 0.225, -0.02 + q * 0.235, 0.46], [c * 0.1, -0.02 + q * 0.115, 0.56], 0.03, 0.006)
		]
	})
	return {
		faces: [{bone: GIANT_BONES.head, marks: FACE, part: 3}],
		parts: [
			{cell: 0.036, colour: PAINT.cloak, look: {size: 0.13, strokes: 70, tilt: 0.12}, lumps: cloak, melt: 0.09},
			{
				cell: 0.023,
				colour: PAINT.skin,
				look: {size: 0.07, strokes: 50, tilt: 0.1},
				lumps: [
					...clawLumps(GIANT_BONES.handL, -1),
					...clawLumps(GIANT_BONES.handR, 1),
					rod(GIANT_BONES.foreL, [0, 0.2, 0], [0, 0.5, 0], 0.075, 0.066),
					rod(GIANT_BONES.foreR, [0, 0.2, 0], [0, 0.5, 0], 0.075, 0.066)
				],
				melt: 0.035
			},
			// A mane of dry grass round the shoulders.
			{
				cell: 0.03,
				colour: PAINT.gold,
				look: {along: p => [p[0], -0.5, p[2]], size: 0.1, strokes: 420, tilt: 0.3},
				lumps: mane,
				melt: 0.05
			},
			// The mask: a long bone face, brows like a roof over the eyes, cheeks cut hollow, a chin like a blade.
			{
				cell: 0.017,
				colour: PAINT.bone,
				look: {along: [0, -1, 0.1], size: 0.06, strokes: 60, tilt: 0.08},
				lumps: mask,
				melt: 0.03
			},
			{cell: 0.021, colour: PAINT.gold, look: {size: 0.06, strokes: 60, tilt: 0.12}, lumps: antlerLumps, melt: 0.025},
			{cell: 0.024, colour: PAINT.gold, look: {size: 0.06, strokes: 40, tilt: 0.1}, lumps: cage, melt: 0.03},
			{...heart(GIANT_BONES.heart, 1), cell: 0.024}
		],
		pieces: {apart: 0.27, most: 60},
		rest: giantFrames(GIANT_POSES.rest),
		whole: [GIANT_BONES.head]
	}
})
