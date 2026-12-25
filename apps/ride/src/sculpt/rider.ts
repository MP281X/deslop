// Rider body and four hairstyles. Colours are palette indices, so one body serves every rider.
import {Array, Number, Record, Tuple} from 'effect'

import {IDENTITY_FRAME, Shape, egg, field, rod} from './clay.ts'
import type {Lump, PlanePoint, Sculpture} from './clay.ts'

import {RIDER_BONES, RIDER_POSES, riderFrames} from '#rig/poses.ts'
import {add, at, normal, sub, turn} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'

const PALETTE = {
	belt: 4,
	board: 9,
	boots: 6,
	coat: 2,
	edge: 10,
	glove: 8,
	hair: 1,
	ink: 13,
	iris: 14,
	legs: 5,
	lips: 15,
	scarf: 11,
	skin: 0,
	trim: 3,
	white: 12,
	wrap: 7
} as const

// Swept back by the wind, one tuft that never lies down.
const WIND_HAIR: readonly (readonly [a: Vector, b: Vector, ra: number, rb: number])[] = [
	[[0.09, 0.27, 0.01], [0.17, 0.2, -0.05], 0.06, 0.012],
	[[0.09, 0.26, 0.05], [0.16, 0.17, 0.075], 0.05, 0.01],
	[[0.1, 0.25, -0.04], [0.13, 0.15, -0.115], 0.045, 0.01],
	[[0.03, 0.3, 0], [0.05, 0.43, 0.06], 0.07, 0.008],
	[[-0.04, 0.3, 0.02], [-0.1, 0.46, 0.05], 0.08, 0.008],
	[[-0.1, 0.24, 0], [-0.3, 0.36, 0.02], 0.085, 0.006],
	[[-0.12, 0.17, -0.03], [-0.36, 0.2, -0.06], 0.085, 0.006],
	[[-0.1, 0.2, 0.06], [-0.3, 0.25, 0.14], 0.08, 0.006],
	[[-0.12, 0.1, 0.03], [-0.31, 0.06, 0.05], 0.075, 0.006],
	[[-0.1, 0.06, -0.05], [-0.24, -0.04, -0.09], 0.06, 0.006],
	[[-0.02, 0.17, 0.12], [-0.12, 0.08, 0.2], 0.055, 0.008],
	[[-0.02, 0.17, -0.12], [-0.12, 0.08, -0.2], 0.055, 0.008]
]

// A cropped bowl with two knots.
const KNOTS_HAIR: readonly (readonly [a: Vector, b: Vector, ra: number, rb: number])[] = [
	[[0.09, 0.25, 0], [0.135, 0.17, 0], 0.07, 0.03],
	[[0.07, 0.24, 0.07], [0.09, 0.12, 0.115], 0.055, 0.025],
	[[0.07, 0.24, -0.07], [0.09, 0.12, -0.115], 0.055, 0.025],
	[[-0.08, 0.12, 0.06], [-0.11, 0.04, 0.08], 0.09, 0.05],
	[[-0.08, 0.12, -0.06], [-0.11, 0.04, -0.08], 0.09, 0.05],
	[[-0.03, 0.3, 0.1], [-0.04, 0.36, 0.13], 0.07, 0.065],
	[[-0.03, 0.3, -0.1], [-0.04, 0.36, -0.13], 0.07, 0.065]
]

// One long braid.
const BRAID_HAIR: readonly (readonly [a: Vector, b: Vector, ra: number, rb: number])[] = [
	[[0.09, 0.26, 0.02], [0.14, 0.17, -0.08], 0.055, 0.012],
	[[0.08, 0.26, 0.04], [0.12, 0.13, 0.11], 0.05, 0.01],
	[[-0.06, 0.28, 0], [-0.17, 0.27, 0], 0.09, 0.05],
	[[-0.17, 0.27, 0], [-0.3, 0.17, 0.02], 0.058, 0.066],
	[[-0.3, 0.17, 0.02], [-0.42, 0.04, 0.04], 0.062, 0.055],
	[[-0.42, 0.04, 0.04], [-0.5, -0.12, 0.05], 0.052, 0.012],
	[[-0.08, 0.12, 0], [-0.1, 0.04, 0], 0.09, 0.05]
]

// A mop, curls all round.
const CURL_CENTRES: readonly Vector[] = [
	[0.1, 0.24, 0.05],
	[0.1, 0.25, -0.05],
	[0.04, 0.3, 0.08],
	[0.04, 0.31, -0.06],
	[-0.05, 0.32, 0.04],
	[-0.06, 0.31, -0.08],
	[-0.13, 0.25, 0.05],
	[-0.14, 0.24, -0.06],
	[-0.13, 0.15, 0.09],
	[-0.14, 0.14, -0.08],
	[-0.12, 0.06, 0],
	[0, 0.2, 0.14],
	[0, 0.2, -0.14],
	[-0.07, 0.09, 0.12],
	[-0.07, 0.09, -0.12],
	[0.02, 0.36, 0.01]
]

type Strand = readonly [a: Vector, b: Vector, ra: number, rb: number]

function hairShape(name: string, strands: readonly Strand[], strokes: number, seed: number) {
	const frames = riderFrames(RIDER_POSES.rest)
	const headFrame = frames[RIDER_BONES.head] ?? IDENTITY_FRAME
	const cap: readonly Lump[] = [
		egg(RIDER_BONES.head, [-0.03, 0.2, 0], [0.152, 0.142, 0.148]),
		egg(RIDER_BONES.head, [-0.055, 0.13, 0], [0.115, 0.12, 0.138]),
		...Array.map(strands, strand => rod(RIDER_BONES.head, strand[0], strand[1], strand[2], strand[3])),
		egg(RIDER_BONES.head, [0.155, 0.115, 0], [0.085, 0.085, 0.115], {cut: true, k: 0.02})
	]
	return new Shape(name, seed).skin(field(cap, frames, 0.02), 0.022, PALETTE.hair, {
		along: turn(headFrame, -1, 0.1, 0),
		size: 0.085,
		strokes,
		tilt: 0.22
	})
}

function oval(cy: number, cz: number, a: number, b: number, count = 14) {
	return Array.makeBy(count, i =>
		Tuple.make(cy + Math.sin((i / count) * 6.283) * b, cz + Math.cos((i / count) * 6.283) * a)
	)
}

function mirrorFace(points: readonly PlanePoint[], side: number) {
	return Array.map(points, pt => Tuple.make(0.118 + pt[1], side * (0.052 + pt[0])))
}

function paintFace(shape: Shape, frames: readonly Frame[], lumps: readonly Lump[]) {
	const headField = field(lumps, frames, 0.03)
	const headFrame = frames[RIDER_BONES.head] ?? IDENTITY_FRAME
	const rayDir = turn(headFrame, -1, 0, 0)
	function cast(y: number, z: number) {
		const ray = {i: 0, p: at(headFrame, 0.4, y, z)}
		while (ray.i < 40) {
			ray.p = add(ray.p, rayDir, headField.distance(ray.p) * 0.9)
			ray.i += 1
		}
		const e = 0.004
		return {
			n: normal([
				headField.distance(add(ray.p, [e, 0, 0])) - headField.distance(sub(ray.p, [e, 0, 0])),
				headField.distance(add(ray.p, [0, e, 0])) - headField.distance(sub(ray.p, [0, e, 0])),
				headField.distance(add(ray.p, [0, 0, e])) - headField.distance(sub(ray.p, [0, 0, e]))
			]),
			p: ray.p
		}
	}
	const eyeBones = [[RIDER_BONES.eyes, 1]] as const
	for (const side of [-1, 1]) {
		shape.paint(
			mirrorFace(
				[
					[-0.027, 0.002],
					[-0.02, 0.022],
					[0.002, 0.032],
					[0.022, 0.024],
					[0.03, 0.003],
					[0.021, -0.021],
					[0, -0.03],
					[-0.019, -0.022]
				],
				side
			),
			PALETTE.white,
			cast,
			eyeBones,
			0.002
		)
		shape.paint(oval(0.119, side * 0.0505, 0.0165, 0.0265), PALETTE.iris, cast, eyeBones, 0.0035)
		shape.paint(oval(0.117, side * 0.0505, 0.0085, 0.017), PALETTE.ink, cast, eyeBones, 0.005)
		shape.paint(oval(0.132, side * 0.0505 - 0.006, 0.0055, 0.0065, 8), PALETTE.white, cast, eyeBones, 0.0065)
		shape.paint(
			mirrorFace(
				[
					[-0.03, 0.012],
					[-0.02, 0.032],
					[0.002, 0.042],
					[0.026, 0.035],
					[0.043, 0.02],
					[0.031, 0.014],
					[0.021, 0.025],
					[0, 0.031],
					[-0.017, 0.023]
				],
				side
			),
			PALETTE.ink,
			cast,
			eyeBones,
			0.0075
		)
		shape.paint(
			mirrorFace(
				[
					[-0.03, 0.05],
					[-0.026, 0.062],
					[0.006, 0.074],
					[0.036, 0.064],
					[0.034, 0.057],
					[0.006, 0.062]
				],
				side
			),
			PALETTE.hair,
			cast,
			[[RIDER_BONES.brow, 1]],
			0.006
		)
	}
	shape.paint(
		[
			[0.05, -0.024],
			[0.053, 0],
			[0.05, 0.024],
			[0.041, 0.018],
			[0.036, 0],
			[0.041, -0.018]
		],
		PALETTE.lips,
		cast,
		[[RIDER_BONES.mouth, 1]],
		0.004
	)
}

function scarfPoint(angle: number, radius: number, y: number) {
	return Tuple.make(Math.cos(angle) * radius + 0.012, y + Math.sin(angle * 2) * 0.012, Math.sin(angle) * radius)
}

function skinCoatAndGear(shape: Shape, frames: readonly Frame[]) {
	// Coat: a short jacket with a wide hem that lifts in the wind.
	shape.skin(
		field(
			[
				rod(RIDER_BONES.hips, [0, 0.06, 0], [0, 0, 0], 0.13, 0.13, {to: RIDER_BONES.chest}),
				egg(RIDER_BONES.chest, [0.012, 0.09, 0], [0.128, 0.16, 0.162]),
				rod(RIDER_BONES.chest, [0, 0.19, -0.13], [0, 0.19, 0.13], 0.07),
				rod(RIDER_BONES.armL, [0, 0, 0], [0, 0.25, 0], 0.078, 0.07),
				rod(RIDER_BONES.foreL, [0, 0, 0], [0, 0.09, 0], 0.07, 0.092),
				rod(RIDER_BONES.armR, [0, 0, 0], [0, 0.25, 0], 0.078, 0.07),
				rod(RIDER_BONES.foreR, [0, 0, 0], [0, 0.09, 0], 0.07, 0.092)
			],
			frames,
			0.05
		),
		0.03,
		PALETTE.coat,
		{size: 0.09, strokes: 40, tilt: 0.1}
	)
	const hem = Array.makeBy(11, i => {
		const a = (i / 11) * 6.283
		const x = Math.cos(a)
		const z = Math.sin(a)
		const length = 0.2 + (x < 0 ? 0.13 : 0) + (i % 2) * 0.03
		return rod(
			x < 0.2 ? RIDER_BONES.tail : RIDER_BONES.hips,
			[x * 0.1, 0.03, z * 0.11],
			[x * 0.215, -length, z * 0.23],
			0.05,
			0.03
		)
	})
	shape.skin(
		field([rod(RIDER_BONES.hips, [0, 0.05, 0], [0, -0.02, 0], 0.125, 0.15), ...hem], frames, 0.05),
		0.03,
		PALETTE.coat,
		{size: 0.11, strokes: 60, tilt: 0.12}
	)
	shape.skin(
		field(
			[
				rod(RIDER_BONES.hips, [0, 0.075, -0.02], [0, 0.075, 0.02], 0.142, 0.142, {flat: [0, 1, 0], thin: 4}),
				egg(RIDER_BONES.hips, [0.14, 0.075, -0.03], [0.03, 0.038, 0.04])
			],
			frames,
			0.015
		),
		0.024,
		PALETTE.belt
	)
	shape.skin(
		field(
			Array.map(
				[
					[RIDER_BONES.foreL, 0.1],
					[RIDER_BONES.foreR, 0.1]
				] as const,
				cuff => rod(cuff[0], [0, cuff[1], 0], [0, cuff[1] + 0.03, 0], 0.1, 0.086)
			),
			frames,
			0.02
		),
		0.026,
		PALETTE.trim,
		{along: turn(frames[RIDER_BONES.foreL] ?? IDENTITY_FRAME, 0, 1, 0), size: 0.06, strokes: 130, tilt: 0.45}
	)
	shape.skin(
		field(
			Array.flatMap(
				[
					[RIDER_BONES.foreL, RIDER_BONES.handL, -1],
					[RIDER_BONES.foreR, RIDER_BONES.handR, 1]
				] as const,
				arm => [
					rod(arm[0], [0, 0.12, 0], [0, 0.235, 0], 0.05, 0.036),
					rod(arm[0], [0, 0.13, 0], [0, 0.15, 0], 0.062, 0.05),
					egg(arm[1], [0, 0.05, 0], [0.03, 0.055, 0.045]),
					...Array.flatMap([-1.5, -0.5, 0.5, 1.5], q => {
						const length = 0.075 - Math.abs(q + 0.3) * 0.009
						const z = q * 0.023
						const r = 0.0155
						return [
							rod(arm[1], [0, 0.085, z], [0.012, 0.085 + length * 0.6, z * 1.35], r, r * 0.95),
							rod(
								arm[1],
								[0.012, 0.085 + length * 0.6, z * 1.35],
								[0.03, 0.085 + length * 1.15, z * 1.5],
								r * 0.95,
								r * 0.75
							)
						]
					}),
					rod(arm[1], [0.005, 0.035, -arm[2] * 0.035], [0.025, 0.075, -arm[2] * 0.075], 0.019, 0.017),
					rod(arm[1], [0.025, 0.075, -arm[2] * 0.075], [0.035, 0.108, -arm[2] * 0.084], 0.017, 0.013)
				]
			),
			frames,
			0.012
		),
		0.0165,
		PALETTE.glove
	)
}

export const rider = {
	name: 'rider',
	shapes: Record.fromEntries([
		[
			'rider',
			() => {
				const frames = riderFrames(RIDER_POSES.rest)
				const head = [
					egg(RIDER_BONES.head, [-0.012, 0.165, 0], [0.142, 0.148, 0.132]),
					egg(RIDER_BONES.head, [0.035, 0.085, 0], [0.098, 0.095, 0.098], {k: 0.08}),
					rod(RIDER_BONES.head, [0.07, 0.02, -0.022], [0.07, 0.02, 0.022], 0.026, 0.026, {k: 0.09}),
					egg(RIDER_BONES.head, [0.128, 0.078, 0], [0.017, 0.015, 0.012], {k: 0.03}),
					egg(RIDER_BONES.head, [-0.005, 0.1, -0.13], [0.02, 0.036, 0.016], {k: 0.02}),
					egg(RIDER_BONES.head, [-0.005, 0.1, 0.13], [0.02, 0.036, 0.016], {k: 0.02}),
					rod(RIDER_BONES.head, [0, 0.06, 0], [-0.01, -0.05, 0], 0.05, 0.055, {k: 0.04})
				]
				const shape = new Shape('rider', 7)
				shape.skin(field(head, frames, 0.03), 0.024, PALETTE.skin)
				skinCoatAndGear(shape, frames)
				shape.skin(
					field(
						Array.flatMap(
							[
								[RIDER_BONES.legL, RIDER_BONES.shinL],
								[RIDER_BONES.legR, RIDER_BONES.shinR]
							] as const,
							leg => [
								rod(leg[0], [0, -0.03, 0], [0, 0.33, 0], 0.1, 0.074),
								rod(leg[1], [0, 0, 0], [0, 0.2, 0], 0.074, 0.062)
							]
						),
						frames,
						0.03
					),
					0.03,
					PALETTE.legs,
					{size: 0.08, strokes: 30, tilt: 0.08}
				)
				shape.skin(
					field(
						Array.flatMap([RIDER_BONES.shinL, RIDER_BONES.shinR], shin => [
							rod(shin, [0, 0.12, 0], [0, 0.17, 0], 0.09, 0.098),
							rod(shin, [0, 0.17, 0], [0, 0.2, 0], 0.092, 0.082)
						]),
						frames,
						0.02
					),
					0.028,
					PALETTE.wrap,
					{size: 0.06, strokes: 150, tilt: 0.5}
				)
				shape.skin(
					field(
						Array.flatMap(
							[
								[RIDER_BONES.shinL, RIDER_BONES.footL],
								[RIDER_BONES.shinR, RIDER_BONES.footR]
							] as const,
							boot => [
								rod(boot[0], [0, 0.18, 0], [0, 0.33, 0], 0.07, 0.062),
								rod(boot[1], [-0.04, -0.01, 0], [0.11, -0.025, 0], 0.062, 0.058),
								egg(boot[1], [0.13, -0.022, 0], [0.066, 0.048, 0.062])
							]
						),
						frames,
						0.03
					),
					0.026,
					PALETTE.boots
				)
				// Scarf knot; the tails are drawn by the game.
				const scarf = Array.flatMap([0, 1, 2, 3, 4, 5, 6, 7, 8], i => {
					const a = (i / 9) * 6.283
					const b = (Number.increment(i) / 9) * 6.283
					return [
						rod(RIDER_BONES.chest, scarfPoint(a, 0.088, 0.245), scarfPoint(b, 0.088, 0.245), 0.05),
						rod(RIDER_BONES.chest, scarfPoint(a + 0.4, 0.078, 0.3), scarfPoint(b + 0.4, 0.078, 0.3), 0.04)
					]
				})
				shape.skin(field(scarf, frames, 0.02), 0.024, PALETTE.scarf, {
					along: [0, 0, 1],
					size: 0.07,
					strokes: 45,
					tilt: 0.12
				})
				// The board: a long leaf, nose up.
				const boardLumps = [
					rod(RIDER_BONES.board, [0, 0.04, -0.98], [0, 0.04, 0.9], 0.225 * 0.8, 0.225, {
						bend: point =>
							point[2] < 0 ? 0.42 * Number.max(0, -point[2] - 0.55) ** 2 : 0.5 * Number.max(0, point[2] - 0.7) ** 2,
						flat: [0, 1, 0],
						thin: 7
					})
				]
				shape.skin(field(boardLumps, frames, 0.03), 0.028, PALETTE.board, {
					pick: (p, n) => (n[1] < -0.35 || Math.abs(p[0]) > 0.175 ? PALETTE.edge : PALETTE.board)
				})
				paintFace(shape, frames, head)
				return shape
			}
		],
		['hair0', () => hairShape('hair0', WIND_HAIR, 70, 7)],
		['hair1', () => hairShape('hair1', KNOTS_HAIR, 70, 11)],
		['hair2', () => hairShape('hair2', BRAID_HAIR, 70, 13)],
		[
			'hair3',
			() =>
				hairShape(
					'hair3',
					Array.map(CURL_CENTRES, (p, index) =>
						Tuple.make(p, add(p, [-0.02, 0.012, 0.01]), 0.066 + (index % 3) * 0.008, 0.06)
					),
					45,
					17
				)
		]
	])
} satisfies Sculpture
