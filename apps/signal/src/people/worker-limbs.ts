// Legs, rolled sleeves and hands of a worker.
import {Number} from 'effect'

import type {Garment} from './garment.ts'

export function sewLeg(garment: Garment, bone: number) {
	garment.limb(
		bone,
		[
			[-0.071, 0.079, 0.071],
			[0.045, 0.114, 0.118],
			[0.161, 0.111, 0.116],
			[0.278, 0.093, 0.099],
			[0.384, 0.088, 0.086],
			[0.443, 0.079, 0.081, 0, 0, [Number.increment(bone), 0.563, -0.439]],
			[0.479, 0.064, 0.057, 0, 0, [Number.increment(bone), 0.811, -0.439]]
		],
		{light: 1.12, tile: 6}
	)
	garment.limb(
		Number.increment(bone),
		[
			[-0.033, 0.066, 0.058, 0, 0, [bone, 0.713, 0.439]],
			[0.044, 0.076, 0.084],
			[0.141, 0.088, 0.087],
			[0.233, 0.061, 0.065],
			[0.266, 0.057, 0.067]
		],
		{light: 1.09, tile: 6}
	)
	garment.limb(
		Number.increment(bone),
		[
			[0.169, 0.087, 0.085],
			[0.217, 0.089, 0.092],
			[0.244, 0.076, 0.079],
			[0.346, 0.057, 0.056],
			[0.427, 0.059, 0.059]
		],
		{light: 0.983, tile: 5}
	)
	garment.limb(
		Number.increment(bone),
		[
			[0.187, 0.092, 0.091],
			[0.219, 0.094, 0.093]
		],
		{light: 1.079, sides: 8, tile: 14}
	)
	garment.limb(
		bone + 2,
		[
			[-0.101, 0.079, 0.147, 0, 0.064],
			[-0.074, 0.089, 0.153, 0, 0.061],
			[-0.037, 0.088, 0.149, 0, 0.061],
			[0.006, 0.07, 0.111, 0, 0.026],
			[0.067, 0.06, 0.066, 0, 0.003]
		],
		{light: 1.013, sides: 10, tile: 5}
	)
	garment.limb(
		bone + 2,
		[
			[-0.102, 0.085, 0.149, 0, 0.063],
			[-0.082, 0.088, 0.157, 0, 0.063]
		],
		{light: 0.857, sides: 10, tile: 14}
	)
}

// One cloth, and the taper of a real forearm.
export function sewArm(garment: Garment, bone: number, side: number) {
	garment.limb(
		bone + 3,
		[
			[-0.082, 0.049, 0.048],
			[-0.043, 0.097, 0.099],
			[0.024, 0.112, 0.118],
			[0.123, 0.096, 0.092],
			[0.181, 0.101, 0.091],
			[0.213, 0.094, 0.094]
		],
		{light: 1.03, tile: 4}
	)
	garment.limb(
		bone + 3,
		[
			[0.162, 0.099, 0.099],
			[0.193, 0.109, 0.106],
			[0.224, 0.102, 0.101],
			[0.233, 0.085, 0.09]
		],
		{light: 1.119, sides: 8, tile: 4}
	)
	garment.limb(
		bone + 3,
		[
			[0.192, 0.076, 0.074],
			[0.271, 0.079, 0.074],
			[0.332, 0.065, 0.059, 0, 0, [bone + 4, 0.56, -0.332]],
			[0.356, 0.054, 0.047, 0, 0, [bone + 4, 0.86, -0.332]]
		],
		{light: 0.967, tile: 7}
	)
	garment.limb(
		bone + 4,
		[
			[-0.049, 0.061, 0.061, 0, 0, [bone + 3, 0.836, 0.332]],
			[0.027, 0.07, 0.069],
			[0.119, 0.081, 0.076],
			[0.19, 0.062, 0.053],
			[0.267, 0.046, 0.045],
			[0.317, 0.04, 0.037]
		],
		{light: 1.086, tile: 7}
	)
	garment.limb(
		bone + 4,
		[
			[0.224, 0.057, 0.063],
			[0.244, 0.063, 0.06],
			[0.304, 0.049, 0.053]
		],
		{light: 1.057, sides: 8, tile: 5}
	)
	garment.limb(
		bone + 5,
		[
			[-0.064, 0.038, 0.045],
			[-0.039, 0.057, 0.054],
			[0.023, 0.063, 0.061],
			[0.059, 0.038, 0.049]
		],
		{light: 1.186, sides: 8, tile: 5}
	)
	garment.bar(
		bone + 5,
		[
			[side * 0.023, -0.032, 0.035],
			[side * 0.042, 0.02, 0.036]
		],
		[0.041, 0.039],
		{light: 0.987, tile: 7}
	)
	for (const k of [0, 1, 2]) {
		garment.box(bone + 5, [-side * 0.022, 0.022 * k - 0.014, 0.045], [0.049, 0.022, 0.021], {light: 1.114, tile: 7})
	}
}

// They unroll only in flight.
export function sewFingers(garment: Garment, fingers: number, side: number) {
	for (const k of [0, 1, 2, 3]) {
		const x = (k - 1.5) * 0.026
		garment.bar(
			fingers,
			[
				[x, 0.025, 0],
				[1.81 * x, 0.15 - 0.017 * Math.abs(k - 1.3), 0.015 * k - 0.021]
			],
			[0.026, 0.028],
			{light: 1.117, tile: 7, top: 0.66}
		)
	}
	garment.bar(
		fingers,
		[
			[side * 0.033, 0.011, 0.036],
			[side * 0.081, 0.08, 0.063]
		],
		[0.035, 0.037],
		{light: 1.08, tile: 7, top: 0.73}
	)
}
