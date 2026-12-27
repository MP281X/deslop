// What sets one worker apart from another: cap, scarf, beard and apron. The shader hides what this one does not wear.
import {Array, Number, Option, pipe} from 'effect'

import type {Garment} from './garment.ts'
import {BACK, HEAD, HEM, PELVIS} from './skeleton.ts'

import type {Vec3} from '#rules/math.ts'

const SIDES = [-1, 1] as const

// Even the backlit silhouettes have different profiles on the same skin.
export function sewDress(garment: Garment) {
	garment.limb(
		HEAD,
		[
			[0.111, 0.12, 0.117, 0, -0.006],
			[0.147, 0.136, 0.128, -0.006, 0.002],
			[0.18, 0.134, 0.129, -0.014, -0.002],
			[0.236, 0.118, 0.089, -0.026, -0.036],
			[0.246, 0.039, 0.037, -0.048, -0.033]
		],
		{light: 1.091, tile: 20}
	)
	garment.limb(
		HEAD,
		[
			[0.119, 0.129, 0.124],
			[0.143, 0.136, 0.137]
		],
		{light: 0.853, tile: 20}
	)
	garment.limb(
		HEAD,
		[
			[-0.093, 0.036, 0.034, 0.01, 0.067],
			[-0.056, 0.074, 0.061, 0, 0.052],
			[-0.021, 0.096, 0.065, 0, 0.026],
			[0.007, 0.093, 0.047, 0, 0.036]
		],
		{light: 0.931, tile: 22}
	)
	garment.limb(
		BACK,
		[
			[0.349, 0.216, 0.161, 0, -0.011],
			[0.426, 0.174, 0.159, 0, -0.016],
			[0.491, 0.124, 0.108, 0, 0.011]
		],
		{light: 1.147, tile: 21}
	)
	for (const side of SIDES) {
		const outer: Vec3 = [side * 0.228, 0.244, -0.134]
		const inner: Vec3 = [side * 0.072, 0.203, -0.187]
		garment.poly(BACK, [[side * 0.081, 0.417, -0.127], [side * 0.179, 0.381, -0.124], outer, inner], {
			light: 1.161,
			tile: 21
		})
		garment.poly(BACK, [outer, inner, [side * 0.218, 0.129, -0.196]], {light: 0.948, tile: 21})
		garment.bar(
			BACK,
			[
				[side * 0.112, 0.374, -0.132],
				[side * 0.14, 0.028, -0.136]
			],
			[0.039, 0.028],
			{light: 0.977, tile: 5}
		)
	}
	garment.bar(
		BACK,
		[
			[0.144, 0.447, -0.108],
			[-0.146, 0.089, -0.151]
		],
		[0.079, 0.047],
		{light: 1.063, tile: 20}
	)
}

// A split hide apron, belted above the hips; raised seams follow the chest.
export function sewApron(garment: Garment) {
	garment.limb(
		BACK,
		[
			[-0.043, 0.171, 0.144, 0, 0.026, [0, 0.77, 0.086]],
			[0.086, 0.199, 0.151, 0, 0.039],
			[0.253, 0.228, 0.151, 0, 0.048],
			[0.317, 0.193, 0.133, 0, 0.052]
		],
		{light: 0.919, sides: 12, tile: 5}
	)
	for (const side of SIDES) {
		garment.bar(
			BACK,
			[
				[side * 0.111, 0.269, 0.136],
				[side * 0.109, 0.451, 0.05]
			],
			[0.049, 0.03],
			{light: 1.114, tile: 5}
		)
		garment.bar(
			BACK,
			[
				[side * 0.109, 0.451, 0.05],
				[side * 0.121, 0.445, -0.097]
			],
			[0.046, 0.028],
			{light: 0.977, tile: 5}
		)
		garment.bar(
			BACK,
			[
				[side * 0.121, 0.448, -0.084],
				[side * 0.149, 0.277, -0.124]
			],
			[0.048, 0.024],
			{light: 0.993, tile: 5}
		)
		garment.box(BACK, [side * 0.11, 0.308, 0.162], [0.032, 0.036, 0.027], {light: 1.078, tile: 9})
		garment.bar(
			PELVIS,
			[
				[side * 0.136, 0.081, 0.082],
				[side * 0.198, -0.094, 0.109]
			],
			[0.062, 0.043],
			{light: 1.071, tile: 5}
		)
	}
	garment.limb(
		PELVIS,
		[
			[0.017, 0.19, 0.156, 0, 0.021],
			[0.079, 0.189, 0.156, 0, 0.019],
			[0.096, 0.181, 0.144, 0, 0.017]
		],
		{light: 0.861, sides: 11, tile: 14}
	)
	garment.box(PELVIS, [0, 0.057, 0.181], [0.108, 0.066, 0.029], {light: 0.931, tile: 9})
	garment.box(PELVIS, [0, 0.058, 0.197], [0.078, 0.04, 0.014], {light: 0.923, tile: 5})
}

// Its two tails hang on the thighs: no stiff skirt.
export function sewTail(garment: Garment, tail: number, side: number) {
	const top: readonly Vec3[] = [
		[0.005 * side, -0.014, 0.175],
		[0.096 * side, -0.014, 0.153],
		[0.182 * side, -0.015, 0.082],
		[0.183 * side, -0.017, -0.092]
	]
	const edges = Array.zip(
		[
			[0.004 * side, -0.432, 0.202],
			[0.098 * side, -0.464, 0.213],
			[0.227 * side, -0.398, 0.127],
			[0.216 * side, -0.318, -0.077]
		] as const,
		top
	)
	pipe(
		edges,
		Array.zip(Array.drop(edges, 1)),
		Array.forEach((pair, i) => {
			garment.poly(HEM, [pair[0][0], pair[1][0], pair[1][1], pair[0][1]], {
				light: 0.879,
				seams: [
					Option.some([tail, 0.806, 0.091, -side * 0.112]),
					Option.some([tail, 0.801, 0.091, -side * 0.112]),
					Option.some([PELVIS, 0.824, 0.089]),
					Option.some([PELVIS, 0.824, 0.089])
				],
				tile: 15,
				uv: [
					[i / 3, 0],
					[Number.increment(i) / 3, 0],
					[Number.increment(i) / 3, 1],
					[i / 3, 1]
				]
			})
		})
	)
}
