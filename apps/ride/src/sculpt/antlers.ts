// The giant: a mask with antlers over an empty cloak that stands open below, a heart where the chest would be, and its rubble chunks.
import {Array, Function, Number, Option, Tuple, pipe} from 'effect'

import {GrowList, IDENTITY_FRAME, Shape, egg, field, rng, rod} from './clay.ts'
import type {Box, Field, PlanePoint, Sculpture, SkinOptions} from './clay.ts'

import {GIANT_BONES, GIANT_POSES, giantFrames} from '#rig/poses.ts'
import {add, at, dot, normal, scale, sub, turn} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'

const PALETTE = {bone: 4, cloak: 0, dark: 1, eye: 7, gold: 3, hand: 2, heart: 5, ink: 6, inside: 8} as const

type GiantPart = {readonly cell: number; readonly colour: number; readonly field: Field; readonly options: SkinOptions}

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

function buildGiantParts(frames: readonly Frame[]) {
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
	return [
		{
			cell: 0.036,
			colour: PALETTE.cloak,
			field: field(cloak, frames, 0.09),
			options: {size: 0.13, strokes: 70, tilt: 0.12}
		},
		{
			cell: 0.023,
			colour: PALETTE.hand,
			field: field(
				[
					...clawLumps(GIANT_BONES.handL, -1),
					...clawLumps(GIANT_BONES.handR, 1),
					rod(GIANT_BONES.foreL, [0, 0.2, 0], [0, 0.5, 0], 0.075, 0.066),
					rod(GIANT_BONES.foreR, [0, 0.2, 0], [0, 0.5, 0], 0.075, 0.066)
				],
				frames,
				0.035
			),
			options: {size: 0.07, strokes: 50, tilt: 0.1}
		},
		// A mane of dry grass round the shoulders.
		{
			cell: 0.03,
			colour: PALETTE.gold,
			field: field(mane, frames, 0.05),
			options: {along: p => [p[0], -0.5, p[2]], size: 0.1, strokes: 420, tilt: 0.3}
		},
		// The mask: a long bone face, brows like a roof over the eyes, cheeks cut hollow, a chin like a blade.
		{
			cell: 0.017,
			colour: PALETTE.bone,
			field: field(mask, frames, 0.03),
			options: {along: [0, -1, 0.1], size: 0.06, strokes: 60, tilt: 0.08}
		},
		{
			cell: 0.021,
			colour: PALETTE.gold,
			field: field(antlerLumps, frames, 0.025),
			options: {size: 0.06, strokes: 60, tilt: 0.12}
		},
		{
			cell: 0.024,
			colour: PALETTE.gold,
			field: field(cage, frames, 0.03),
			options: {size: 0.06, strokes: 40, tilt: 0.1}
		},
		{
			cell: 0.024,
			colour: PALETTE.heart,
			field: field(
				[
					egg(GIANT_BONES.heart, [0, 0, 0], [0.155, 0.165, 0.14]),
					egg(GIANT_BONES.heart, [-0.05, 0.07, 0.03], [0.1, 0.1, 0.1]),
					egg(GIANT_BONES.heart, [0.06, 0.06, 0.02], [0.1, 0.1, 0.1])
				],
				frames,
				0.05
			),
			options: {
				pick: p =>
					Math.sin(p[0] * 41 + p[1] * 23) + Math.sin(p[1] * 37 - p[0] * 19) > 1.05 ? PALETTE.inside : PALETTE.heart,
				size: 0.07,
				strokes: 170,
				tilt: 0.2
			}
		}
	] satisfies readonly GiantPart[]
}

function mirrorMask(points: readonly PlanePoint[], side: number) {
	return Array.map(points, pt => Tuple.make(pt[0] * side, pt[1]))
}

function paintMask(shape: Shape, frames: readonly Frame[], maskField: Field) {
	// The painted face: slits of ink with a coal in each, a red stripe, three marks on each cheek.
	const headFrame = frames[GIANT_BONES.head] ?? IDENTITY_FRAME
	const rayDir = turn(headFrame, 0, 0, -1)
	const headBones = [[GIANT_BONES.head, 1]] as const
	function mark(pts: readonly PlanePoint[], colour: number, lift: number) {
		shape.paint(
			Array.map(pts, pt => Tuple.make(pt[1], pt[0])),
			colour,
			(y, x) => {
				const ray = {i: 0, p: at(headFrame, x, y, 0.6)}
				while (ray.i < 50) {
					ray.p = add(ray.p, rayDir, maskField.distance(ray.p) * 0.85)
					ray.i += 1
				}
				const e = 0.01
				return {
					n: normal([
						maskField.distance(add(ray.p, [e, 0, 0])) - maskField.distance(sub(ray.p, [e, 0, 0])),
						maskField.distance(add(ray.p, [0, e, 0])) - maskField.distance(sub(ray.p, [0, e, 0])),
						maskField.distance(add(ray.p, [0, 0, e])) - maskField.distance(sub(ray.p, [0, 0, e]))
					]),
					p: ray.p
				}
			},
			headBones,
			lift
		)
	}
	for (const side of [-1, 1]) {
		mark(
			mirrorMask(
				[
					[0.028, 0.165],
					[0.05, 0.2],
					[0.09, 0.232],
					[0.148, 0.268],
					[0.142, 0.225],
					[0.118, 0.182],
					[0.08, 0.155],
					[0.05, 0.15]
				],
				side
			),
			PALETTE.ink,
			0.006
		)
		mark(
			mirrorMask(
				[
					[0.062, 0.186],
					[0.08, 0.2],
					[0.104, 0.214],
					[0.112, 0.2],
					[0.098, 0.18],
					[0.078, 0.172]
				],
				side
			),
			PALETTE.eye,
			0.012
		)
		mark(
			mirrorMask(
				[
					[0.08, 0.182],
					[0.088, 0.2],
					[0.096, 0.202],
					[0.094, 0.183]
				],
				side
			),
			PALETTE.ink,
			0.017
		)
		for (const idx of [0, 1, 2]) {
			const y = [0.1, 0.06, 0.022][idx] ?? 0
			mark(
				mirrorMask(
					[
						[0.05 - idx * 0.006, y - 0.012],
						[0.088 - idx * 0.012, y + 0.018],
						[0.092 - idx * 0.012, y + 0.008],
						[0.054 - idx * 0.006, y - 0.024]
					],
					side
				),
				PALETTE.heart,
				0.006
			)
		}
	}
	mark(
		[
			[-0.012, 0.42],
			[0.013, 0.425],
			[0.02, 0.33],
			[0.004, 0.24],
			[-0.018, 0.33]
		],
		PALETTE.heart,
		0.006
	)
}

function giantShape() {
	const frames = giantFrames(GIANT_POSES.rest)
	const parts = buildGiantParts(frames)
	const whole = new Shape('giant', 23)
	for (const part of parts) whole.skin(part.field, part.cell, part.colour, part.options)
	pipe(
		parts,
		Array.findFirst(part => part.colour === PALETTE.bone),
		Option.map(maskPart => paintMask(whole, frames, maskPart.field))
	)
	return whole
}

function roundThree(value: number) {
	return Option.getOrElse(Number.parse(value.toFixed(3)), Function.constant(0))
}

function sampleSeeds(
	bounds: Box,
	nearest: (p: Vector) => readonly [distance: number, colour: number],
	rnd: () => number
) {
	const seeds = new GrowList<Vector>()
	const state = {i: 0}
	while (state.i < 90_000 && seeds.length < 60) {
		const p: Vector = [
			bounds[0][0] + rnd() * (bounds[1][0] - bounds[0][0]),
			bounds[0][1] + rnd() * (bounds[1][1] - bounds[0][1]),
			bounds[0][2] + rnd() * (bounds[1][2] - bounds[0][2])
		]
		if (p[1] >= 0 && nearest(p)[0] < -0.01) {
			const gap = p[1] > 1.5 ? 0.2 : 0.27
			if (
				Array.every(seeds.items, q => {
					const d = sub(p, q)
					return Math.hypot(d[0], d[1], d[2]) > gap
				})
			) {
				seeds.add(p)
			}
		}
		state.i += 1
	}
	return seeds.items
}

export const antlers = {
	name: 'antlers',
	shapes: {
		giant: giantShape,
		// The same giant in pieces: real chunks with an inside.
		rubble: () => {
			const parts = buildGiantParts(giantFrames(GIANT_POSES.rest))
			const shape = new Shape('rubble', 29)
			function nearest(p: Vector) {
				const best = {colour: 0, distance: 1e9}
				for (const part of parts) {
					const v = part.field.distance(p)
					if (v < best.distance) {
						best.distance = v
						best.colour = part.colour
					}
				}
				return Tuple.make(best.distance, best.colour)
			}
			const seeds = sampleSeeds(
				Array.reduce(
					parts,
					[
						[9, 9, 9],
						[-9, -9, -9]
					] satisfies Box,
					(box, part) =>
						[
							[
								Number.min(box[0][0], part.field.box[0][0]),
								Number.min(box[0][1], part.field.box[0][1]),
								Number.min(box[0][2], part.field.box[0][2])
							],
							[
								Number.max(box[1][0], part.field.box[1][0]),
								Number.max(box[1][1], part.field.box[1][1]),
								Number.max(box[1][2], part.field.box[1][2])
							]
						] satisfies Box
				),
				nearest,
				rng(5)
			)
			const centres = Array.flatMap(seeds, (c, k) => {
				const near = Array.filter(seeds, q => {
					const d = sub(q, c)
					return q !== c && Math.hypot(d[0], d[1], d[2]) < 1
				})
				const start: number = shape.vertexCount
				shape.skin(
					{
						box: [sub(c, [0.36, 0.36, 0.36]), add(c, [0.36, 0.36, 0.36])],
						distance: p => {
							const state = {d: -1e9}
							for (const q of near) {
								const n = sub(q, c)
								state.d = Number.max(state.d, dot(sub(p, scale(add(c, q), 0.5)), n) / Math.hypot(n[0], n[1], n[2]))
							}
							return Number.max(
								nearest(p)[0],
								state.d + 0.012 + 0.012 * Math.sin(p[0] * 31 + k) * Math.sin(p[1] * 27) * Math.sin(p[2] * 29)
							)
						},
						weights: () => [[k, 1]]
					},
					0.045,
					0,
					{
						pick: p => {
							const hit = nearest(p)
							return hit[0] < -0.018 ? PALETTE.inside : hit[1]
						}
					}
				)
				const shifted = shape.recenterFrom(start)
				return [
					roundThree(shifted.mean[0]),
					roundThree(shifted.mean[1]),
					roundThree(shifted.mean[2]),
					roundThree(shifted.radius)
				]
			})
			shape.centres = Option.some(centres)
			return shape
		}
	}
} satisfies Sculpture
