// The loaded handcart: a bin of three oak courses on two axles, and embers in it.
import {Array} from 'effect'

import {Garment} from './garment.ts'
import {AXLES, CART} from './skeleton.ts'
import {Y, angles} from './vectors.ts'

import type {Vec3} from '#rules/math.ts'

const SIDES = [-1, 1] as const

function sewSide(garment: Garment, side: number) {
	garment.bar(
		CART,
		[
			[side * 0.302, 0.939, -1.082],
			[side * 0.312, 0.899, -0.56]
		],
		[0.061, 0.066],
		{light: 1.113, tile: 10}
	)
	garment.bar(
		CART,
		[
			[side * 0.302, 0.939, -0.961],
			[side * 0.302, 0.939, -0.751]
		],
		[0.083, 0.076],
		{light: 0.996, tile: 8}
	)
	for (const z of [-0.556, 0.561]) {
		garment.bar(
			CART,
			[
				[side * 0.436, 0.392, z],
				[side * 0.529, 0.976, z * 1.194]
			],
			[0.063, 0.073],
			{light: 1.29, tile: 8}
		)
		garment.box(CART, [side * 0.523, 0.898, z * 1.182], [0.043, 0.051, 0.056], {light: 0.909, tile: 9})
	}
	const x = side * 0.511
	for (const axle of AXLES) {
		garment.wheel(axle, [x, 0, 0], {deep: 0.128, radius: 0.226, wide: 0.077}, {light: 1.082, tile: 8})
		garment.box(axle, [x, 0, 0], [0.156, 0.136, 0.128], {light: 1.19, tile: 8})
		for (const spoke of [0, 1, 2]) {
			const angle = (Math.PI * spoke) / 3
			const end: Vec3 = [x, 0.211 * Math.cos(angle), 0.211 * Math.sin(angle)]
			garment.bar(axle, [end, [x, -end[1], -end[2]]], [0.073, 0.047], {light: 1.18, tile: 10})
		}
	}
}

export function sewCart() {
	const garment = new Garment()
	garment.box(CART, [0, 0.342, 0], [0.834, 0.184, 1.336], {light: 0.917, tile: 10})
	// One cut of grain wraps each side of the bin, over the stepped joins between the boards too.
	Array.forEach([1, 0.934, 1.066], (light, i) => {
		const start: number = garment.corners
		const wide = 1 + i * 0.072
		garment.box(CART, [0, 0.471 + i * 0.187, 0], [0.871 * wide, 0.18, 1.231 * wide], {
			light,
			tile: 10,
			top: (wide + 0.064) / wide
		})
		garment.repaint(start, corner => [corner.u, (corner.v + i) / 3, corner.light])
	})
	garment.box(CART, [0, 0.969, 0], [1.091, 0.108, 1.537], {light: 1.203, tile: 8})
	garment.box(CART, [0, 1.028, 0], [0.953, 0.039, 1.424], {light: 1.21, tile: 11})
	for (const side of SIDES) sewSide(garment, side)
	for (const axle of AXLES) {
		garment.bar(
			axle,
			[
				[-0.593, 0, 0],
				[0.593, 0, 0]
			],
			[0.056, 0.058],
			{axis: Y, light: 0.873, tile: 9}
		)
	}
	for (const i of Array.range(0, 10)) {
		const at: Vec3 = [0.231 * Math.sin(i * 7.849), 1.061 + 0.028 * Math.sin(2.1 * i), 0.534 * Math.cos(i * 4.348)]
		garment.box(CART, at, [0.291, 0.172, 0.23], {
			frame: angles(at, 0.713 * i, 0.46 * Math.cos(i), 0.33 * Math.sin(i)),
			light: 1.18,
			tile: 11,
			top: 0.723
		})
	}
	return garment.finish()
}
