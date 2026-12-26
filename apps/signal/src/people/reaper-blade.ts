// The sickle and its haft, and the chips he breaks into.
import {Array, Number, pipe} from 'effect'

import type {Uv} from './garment.ts'
import {EDGE, FLARE, RIM} from './reaper-shell.ts'
import type {Shell} from './reaper-shell.ts'
import {CHIPS, GRIP, TOOL} from './skeleton.ts'
import {mix} from './vectors.ts'

import type {Vec3} from '#rules/math.ts'

const PARTS = 26
const SIDES = [0, 1] as const
// x, y, half width and height of every chip, for each of the three heaps.
const HEAPS = [
	[
		[-91, 33, 12, 8],
		[-46, 57, 23, 9],
		[-6, 21, 9, 7],
		[17, 47, 19, 10],
		[45, 3, 17, 7],
		[70, 32, 28, 12]
	],
	[
		[-93, 22, 32, 11],
		[-64, 2, 7, 5],
		[-40, 51, 9, 6],
		[66, 51, 7, 4],
		[84, 6, 9, 5]
	],
	[
		[-70, 16, 13, 9],
		[-27, 1, 6, 4],
		[29, 59, 25, 11],
		[65, 11, 15, 7],
		[91, 35, 6, 6]
	]
] as const

type Edges = readonly [Uv, Uv]

function lift(point: Uv, z: number) {
	return [point[0], point[1], z] satisfies Vec3
}

function sewFace(shell: Shell, from: Edges, to: Edges, z: number) {
	const face = [from[0], to[0], to[1], from[1]]
	shell.patch(
		TOOL,
		Array.map(face, point => lift(point, z)),
		Array.map(face, (point, i) => [83 + point[0] + (i < 2 ? 5 : 3), 245 - point[1]] satisfies Uv),
		{tile: FLARE}
	)
	const high = z * 1.19
	for (const side of SIDES) {
		const other = side === 0 ? 1 : 0
		const inward = side === 0 ? 0.186 : 0.151
		const a = lift(from[side], high)
		const b = lift(to[side], high)
		shell.patch(
			TOOL,
			[a, b, mix(b, lift(to[other], high), inward), mix(a, lift(from[other], high), inward)],
			[
				[101, 107],
				[102, 111],
				[105, 108],
				[107, 109]
			],
			{tile: EDGE}
		)
	}
}

export function sewBlade(shell: Shell) {
	// Hand and grip are bones of their own: the weapon spins away from the fist.
	shell.loft(
		GRIP,
		[
			[-33, 8, 8],
			[-29, 11, 11],
			[-20, 8, 8],
			[30, 7, 7],
			[44, 9, 9]
		],
		[89, 321, 87, 255],
		{wide: 5}
	)
	for (const y of [-30, -19, 26, 39]) {
		shell.loft(
			GRIP,
			[
				[y - 4, 12, 12],
				[y + 3, 12, 12]
			],
			[79, 248, 90, 246],
			{wide: 4}
		)
	}
	// Both edges, along a curve that follows the drawing of him from the front.
	const edges = Array.makeBy(Number.increment(PARTS), i => {
		const t = i / PARTS
		const v = 1 - t
		const x = 3 * t * v * v * -92 + 3 * t * t * v * 58 + t * t * t * 135
		const y = 3 * t * v * v * 94 + 3 * t * t * v * 211 + 95 * t * t * t
		const dx = 3 * v * v * -92 + 6 * t * v * 150 + 3 * t * t * 77
		const dy = 3 * v * v * 94 + 6 * t * v * 117 - 3 * t * t * 116
		const by = ((8 + 9 * Math.sin(Math.PI * t)) * Number.min(1, 4.27 * (1 - t))) / Math.hypot(dx, dy)
		return [
			[x - dy * by, y + dx * by],
			[x + dy * by, y - dx * by]
		] satisfies Edges
	})
	pipe(
		edges,
		Array.zip(Array.drop(edges, 1)),
		Array.forEach(pair => {
			sewFace(shell, pair[0], pair[1], -5)
			sewFace(shell, pair[0], pair[1], 5)
			for (const side of SIDES) {
				const a = pair[0][side]
				const b = pair[1][side]
				shell.patch(
					TOOL,
					[lift(a, -5), lift(b, -5), lift(b, 5), lift(a, 5)],
					[
						[132, 101],
						[135, 102],
						[127, 103],
						[131, 99]
					],
					{tile: side === 0 ? RIM : FLARE}
				)
			}
		})
	)
}

// They are seen only once he breaks.
export function sewChips(shell: Shell) {
	Array.forEach(HEAPS, (heap, i) => {
		for (const chip of heap) {
			const z = 24 * Math.sin(chip[0])
			const a: Vec3 = [chip[0] - chip[2], chip[1], z]
			const c: Vec3 = [chip[0] + chip[2], Number.increment(chip[1]), z + 2]
			const d: Vec3 = [chip[0] - chip[2] * 0.133, chip[1] + chip[3] * 1.196, z - 7]
			const e: Vec3 = [chip[0] + chip[2] * 0.571, chip[1] + chip[3], Number.increment(z)]
			const f: Vec3 = [chip[0] - chip[2] * 0.561, chip[1] + 0.416 * chip[3], z + 13]
			shell.patch(
				CHIPS + i,
				[a, f, d],
				[
					[119, 492],
					[138, 501],
					[109, 474]
				]
			)
			shell.patch(
				CHIPS + i,
				[f, e, d],
				[
					[116, 503],
					[149, 506],
					[109, 474]
				],
				{light: 1.22}
			)
			shell.patch(
				CHIPS + i,
				[c, e, f, a],
				[
					[138, 520],
					[143, 505],
					[119, 488],
					[112, 509]
				]
			)
			shell.patch(
				CHIPS + i,
				[a, d, e, c],
				[
					[109, 475],
					[121, 483],
					[140, 491],
					[128, 507]
				]
			)
			shell.rod(CHIPS + i, [a, c], 2.52, {top: 0.823})
		}
	})
}
