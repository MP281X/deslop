// A worker: one body in one coat for all of them.
import {Number, Tuple} from 'effect'

import {Garment} from './garment.ts'
import type {Spot} from './garment.ts'
import {BACK, CART, HALVES, PELVIS, TOOL} from './skeleton.ts'
import {sewApron, sewDress, sewTail} from './worker-dress.ts'
import {sewHead} from './worker-face.ts'
import {sewArm, sewFingers, sewLeg} from './worker-limbs.ts'

function isOnRight(corner: Spot) {
	return corner.bone >= HALVES[1].limbs
}

function trouser(corner: Spot) {
	return isOnRight(corner)
		? Tuple.make(0.962 - corner.u * 0.689, 0.549 + 1.462 * corner.y, corner.light)
		: Tuple.make(0.097 + corner.u * 0.631, 0.968 - 1.621 * (corner.y + 0.081), corner.light)
}

function sleeve(corner: Spot) {
	const isRight = isOnRight(corner)
	const low = corner.y + (corner.bone % 6 === 1 ? 0.439 : 0)
	return Tuple.make(
		isRight ? 0.994 - corner.u * 0.862 : 0.032 + corner.u * 0.759,
		Number.min(1, 0.941 - low * (isRight ? 0.937 : 1.168)),
		corner.light
	)
}

function cuff(corner: Spot) {
	const u = isOnRight(corner) ? 0.967 - corner.u * 0.676 : 0.063 + corner.u * 0.697
	return corner.bone % 6 === 2
		? Tuple.make(u, 0.071 + 0.337 * corner.v, corner.light * 0.611)
		: Tuple.make(u, 0.414 + 0.483 * corner.v, corner.light * 0.743)
}

export function sewWorker() {
	const garment = new Garment()
	sewHead(garment)
	garment.limb(
		BACK,
		[
			[0.369, 0.112, 0.099],
			[0.471, 0.079, 0.078, 0, 0.026],
			[0.526, 0.072, 0.064, 0, 0.045]
		],
		{light: 0.918, tile: 7}
	)
	garment.limb(
		PELVIS,
		[
			[-0.129, 0.159, 0.119],
			[-0.03, 0.193, 0.153],
			[0.075, 0.174, 0.139],
			[0.108, 0.158, 0.121]
		],
		{light: 0.934, sides: 10, tile: 6}
	)
	garment.limb(
		BACK,
		[
			[-0.057, 0.154, 0.123, 0, 0, [0, 0.95, 0.086]],
			[0.015, 0.176, 0.141, 0, 0, [0, 0.451, 0.086]],
			[0.166, 0.216, 0.159, 0, 0.003],
			[0.286, 0.239, 0.169, 0, 0.011],
			[0.386, 0.245, 0.144],
			[0.43, 0.198, 0.126],
			[0.464, 0.093, 0.092]
		],
		{light: 0.94, sides: 12, tile: 4}
	)
	garment.limb(
		BACK,
		[
			[0.406, 0.115, 0.092, 0, 0.014],
			[0.453, 0.11, 0.098, 0, 0.016],
			[0.481, 0.097, 0.083, 0, 0.013]
		],
		{light: 1.041, tile: 4}
	)
	sewDress(garment)
	sewApron(garment)
	for (const half of HALVES) {
		sewTail(garment, half.tail, half.side)
		sewLeg(garment, half.limbs)
		sewArm(garment, half.limbs, half.side)
		sewFingers(garment, half.fingers, half.side)
	}
	// Pairs of limbs are cut from neighbouring parts of the painted cloth, so a cuff and its sleeve or two halves of a trouser share one seam.
	garment.repaint(0, corner => {
		const own = [corner.u, corner.v, corner.light] as const
		if (corner.bone < HALVES[0].limbs || corner.bone >= CART) return own
		const part = corner.bone % 6
		if (corner.tile === 4 && part === 3) return trouser(corner)
		if (corner.tile === 6 && part < 2) return sleeve(corner)
		if (corner.tile === 5 && part < 3) return cuff(corner)
		if (corner.tile !== 7) return own
		return [
			0.191 + 0.58 * (isOnRight(corner) ? 1 - corner.u : corner.u),
			0.216 + (isOnRight(corner) ? 0.186 : 0) + 0.289 * corner.v,
			corner.light
		]
	})
	// The sledge: its face is exactly 0.077 m from the middle of the haft and 1.040 m over the ground when it meets the anvil.
	garment.limb(
		TOOL,
		[
			[-0.132, 0.024, 0.025],
			[-0.122, 0.032, 0.032],
			[0.36, 0.023, 0.024],
			[0.467, 0.033, 0.028]
		],
		{light: 1.173, sides: 7, tile: 5}
	)
	garment.box(TOOL, [0, 0.421, 0], [0.139, 0.156, 0.154], {light: 1.431, tile: 8})
	garment.box(TOOL, [0, 0.423, 0.064], [0.164, 0.131, 0.026], {light: 1.693, tile: 8})
	garment.box(TOOL, [0, 0.422, -0.103], [0.107, 0.12, 0.089], {light: 1.051, tile: 8})
	return garment.finish()
}
