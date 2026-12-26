// A worker's head. The painted portrait is wrapped between the temples over the planes of the cheekbones, not laid in front of them.
import {Array, Number, pipe} from 'effect'

import type {Garment, Ring} from './garment.ts'
import {HEAD, KNOT} from './skeleton.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDES = [-1, 1] as const
const PARTS = 10
// Height, half width, depth, how far ahead, where on the portrait, and how far the nose stands out.
const BANDS: readonly Band[] = [
	[-0.063, 0.041, 0.046, 0.069, 0.007, 0],
	[-0.031, 0.083, 0.074, 0.04, 0.123, 0],
	[0.002, 0.101, 0.091, 0.022, 0.269, 0.007],
	[0.049, 0.107, 0.099, 0.011, 0.451, 0.022],
	[0.079, 0.11, 0.092, 0.008, 0.619, 0.011],
	[0.109, 0.112, 0.099, 0.008, 0.739, 0],
	[0.151, 0.103, 0.096, 0.003, 0.951, 0],
	[0.184, 0.079, 0.077, -0.003, 0.998, 0]
]
const NAPE: Array.NonEmptyReadonlyArray<Ring> = [
	[-0.032, 0.057, 0.063, 0, -0.013],
	[0.057, 0.109, 0.082, 0, -0.021],
	[0.129, 0.116, 0.093, 0, -0.033],
	[0.184, 0.11, 0.099, 0, -0.021],
	[0.219, 0.072, 0.077, 0, -0.018],
	[0.224, 0.022, 0.027, 0, -0.016]
]
const BUN_RINGS: Array.NonEmptyReadonlyArray<Ring> = [
	[0.148, 0.051, 0.056, 0, -0.089],
	[0.212, 0.064, 0.067, 0, -0.103],
	[0.231, 0.043, 0.039, 0, -0.112],
	[0.26, 0.067, 0.067, 0, -0.117],
	[0.297, 0.043, 0.048, 0, -0.113],
	[0.301, 0.014, 0.017, 0, -0.111]
]

type Band = readonly [y: number, wide: number, deep: number, z: number, v: number, nose: number]

function skinPoint(band: Band, i: number) {
	const angle = (i / PARTS - 0.5) * Math.PI
	return [
		band[1] * Math.sin(angle),
		band[0],
		band[3] + band[2] * Math.cos(angle) + (i === 5 ? band[5] : 0)
	] satisfies Vec3
}

function outward(u: number) {
	return [Math.sin((u - 0.5) * Math.PI), 0, Math.cos((u - 0.5) * Math.PI)] satisfies Vec3
}

export function sewHead(garment: Garment) {
	pipe(
		BANDS,
		Array.zip(Array.drop(BANDS, 1)),
		Array.forEach(pair => {
			forRange(0, PARTS, i => {
				const u = (i + 0.18) / 10.36
				const v = (i + 1.18) / 10.36
				const next = Number.increment(i)
				garment.poly(
					HEAD,
					[skinPoint(pair[0], i), skinPoint(pair[0], next), skinPoint(pair[1], next), skinPoint(pair[1], i)],
					{
						light: 1.083,
						soft: [outward(u), outward(v), outward(v), outward(u)],
						tile: 0,
						uv: [
							[u, pair[0][4]],
							[v, pair[0][4]],
							[v, pair[1][4]],
							[u, pair[1][4]]
						]
					}
				)
			})
		})
	)
	// The nape and the swept-back ridge, and a shorter crown for the bald head.
	garment.limb(HEAD, NAPE, {light: 0.884, sides: 10, tile: 12})
	garment.limb(
		HEAD,
		[
			[0.139, 0.11, 0.097],
			[0.187, 0.111, 0.096],
			[0.217, 0.069, 0.067],
			[0.221, 0.023, 0.023]
		],
		{light: 0.911, sides: 10, tile: 12}
	)
	for (const side of SIDES) {
		garment.limb(
			HEAD,
			[
				[0.019, 0.011, 0.014, 0.1 * side, 0.016],
				[0.053, 0.019, 0.027, 0.107 * side, 0.001],
				[0.09, 0.016, 0.024, 0.104 * side, 0.003]
			],
			{light: 1.101, sides: 6, tile: 7}
		)
		garment.bar(
			HEAD,
			[
				[0.094 * side, 0.122, -0.039],
				[0.101 * side, 0.178, 0.033]
			],
			[0.027, 0.049],
			{light: 0.974, tile: 12, top: 1.37}
		)
	}
	garment.limb(KNOT, BUN_RINGS, {light: 0.935, sides: 8, tile: 13})
	garment.limb(
		KNOT,
		[
			[0.211, 0.057, 0.053, 0, -0.104],
			[0.23, 0.047, 0.046, 0, -0.109]
		],
		{light: 1.071, sides: 8, tile: 14}
	)
}
