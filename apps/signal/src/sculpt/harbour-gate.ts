// The way through the bulkhead: an arch of ballast blocks under the timbers of an old ship, with light behind it.
import {Array, Number} from 'effect'

import {KIND} from './harbour-clay.ts'
import type {Clay} from './harbour-clay.ts'
import {lantern} from './harbour-piers.ts'
import {mast, net, sail} from './harbour-ships.ts'
import {GATE} from './harbour-ways.ts'
import {OUT} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'

// Half the width of the opening, and metres the bulkhead runs to each side.
const HALF = 1.08
const REACH = 9
// Blocks the arch is made of.
const BLOCKS = 16

function spot(x: number, y: number, z: number) {
	return add(GATE, [x, y, z])
}

// Round the arch, `out` times its radius from its middle.
function crown(step: number, out: number, z: number) {
	const angle = (step / BLOCKS) * Math.PI
	return spot(out * HALF * Math.cos(angle), 1.51 + out * 0.89 * Math.sin(angle), z)
}

function plate(step: number) {
	const cos = Math.cos((step / BLOCKS) * Math.PI)
	return spot(HALF * 1.38 * cos, 3.71 + 0.56 * cos, 0)
}

function arch(clay: Clay) {
	forRange(1, Number.increment(BLOCKS), step => {
		const last = Number.decrement(step)
		// Its throw keeps every later one in place.
		clay.dice.roll()
		const shade = clay.dice.within(0.75, 1.23)
		const inner = [crown(last, 1, 0.25), crown(step, 1, 0.25)] as const
		const outer = [crown(last, 1.38, 0.25), crown(step, 1.38, 0.25)] as const
		clay.quad([inner[0], inner[1], outer[1], outer[0]], {
			kind: KIND.stone,
			patch: [0.035, 0.13, 0.61, 0.89],
			shade: shade * 1.88
		})
		clay.stroke(inner[0], outer[0], {end: 0.013, radius: 0.014, sides: 3})
		clay.quad([inner[0], inner[1], crown(step, 1, -0.38), crown(last, 1, -0.38)], {kind: KIND.stone, shade: 0.54})
		clay.quad([outer[0], outer[1], plate(step), plate(last)], {
			patch: [last / BLOCKS, 1, step / BLOCKS, 0],
			shade: 0.66
		})
		const middle = spot(0, 1.51, -0.31)
		clay.quad([crown(last, 1, -0.31), crown(step, 1, -0.31), middle, middle], {kind: KIND.doorlight})
	})
	clay.quad([spot(-HALF, 1.51, -0.31), spot(HALF, 1.51, -0.31), spot(HALF, 0, -0.31), spot(-HALF, 0, -0.31)], {
		kind: KIND.doorlight
	})
	for (const side of [-1, 1]) {
		const x = side * HALF
		clay.quad([spot(x, 1.51, 0.19), spot(x, 1.51, -0.46), spot(x, 0, -0.46), spot(x, 0, 0.19)], {
			kind: KIND.stone,
			shade: 1.23
		})
		clay.beam(spot(side * 1.22, 0, -0.37), spot(side * 1.28, 2.13, -0.37), {height: 0.27, shade: 1.3, width: 0.42})
	}
}

// The upper edge of the bulkhead, `step` metres past the opening.
function gunwale(side: number, step: number) {
	const x = side * (1.48 + step)
	return spot(x, 3.67 + x * 0.46 + 0.012 * x * x + 0.092 * Math.sin(x * 0.93), -Math.abs(x) * 0.08)
}

function wall(harbour: Clay, side: number) {
	for (const row of Array.range(0, 3)) {
		harbour.beam(spot(side * 1.254, row * 0.38, 0.01), spot(side * 1.254, Number.increment(row) * 0.38 - 0.01, 0.01), {
			height: 0.49,
			kind: KIND.stone,
			shade: harbour.dice.within(1.48, 2.1),
			width: 0.364
		})
	}
	forRange(0, Number.increment(REACH), step => {
		const x = side * (1.48 + step)
		if (step > 0) {
			const from = gunwale(side, Number.decrement(step))
			const to = gunwale(side, step)
			forRange(0, 3, row => {
				const top = -row * 3
				harbour.quad([add(from, UP, top), add(to, UP, top), add(to, UP, top - 3), add(from, UP, top - 3)], {
					patch: [0.145, 0.04, 0.62, 0.969],
					shade: 0.79
				})
			})
			harbour.beam(from, to, {height: 0.29, shade: 1.73, width: 0.42})
			harbour.smear(add(from, [0, 0.09, 0.19]), add(to, [0, 0.09, 0.19]), 0.29, KIND.glint)
			harbour.smear(add(from, [0, 0.134, 0.18]), add(to, [0, 0.16, 0.18]), 0.28)
			harbour.beam(add(from, UP, 0.16), add(to, UP, 0.16), {height: 0.075, kind: KIND.gilt, width: 0.14})
		}
		if (step % 3 === 2) {
			harbour.beam(spot(x - 0.62, -4, 0.05 - Math.abs(x) * 0.08), add(gunwale(side, step), OUT, 0.046), {
				height: 0.27,
				shade: 0.81,
				taper: 0.82,
				width: 0.18
			})
		}
		if (step > 0) {
			const from = gunwale(side, Number.decrement(step))
			const to = gunwale(side, step)
			for (const share of [0.37, 0.62, 0.94]) {
				const top = between(from, to, share)
				const low = add(top, [harbour.dice.within(-0.68, 0.22), -harbour.dice.within(4.21, 6.6), 0.12])
				harbour.stroke(add(top, [0, -0.29, 0.05]), low, {end: 0.001, radius: harbour.dice.within(0.08, 0.19), sides: 3})
			}
		}
	})
	lantern(harbour, spot(side * 1.64, 1.55, 0.43), 0.168)
	harbour.slab([...spot(side * 1.64, 2.1, 0.42), 0.39, 0.42, 2.1, 0, 0, 'post'])
	harbour.beam(spot(side * 1.64, 1.91, -0.06), spot(side * 1.64, 1.91, 0.57), {height: 0.12, width: 0.09})
}

// The crow's nest over it.
function nest(clay: Clay) {
	for (const side of [-1, 1]) {
		for (const end of [-1, 1]) {
			clay.beam(spot(5 + side * 0.72, 3, -0.76 + end * 0.88), spot(5.43 + side * 0.72, 7.48, -0.76 + end * 0.88), {
				height: 0.23,
				shade: 0.87,
				width: 0.17
			})
			clay.beam(spot(5.43 + side * 1.29, 7.48, -0.76 + end * 1.12), spot(5.43, 7.94, -0.76 + end * 1.12), {
				height: 0.22,
				shade: 1.36,
				width: 0.16
			})
		}
	}
	for (const side of [-1, 1]) {
		const x = 5.43 + side * 1.35
		clay.quad([spot(x, 7.43, -2.14), spot(x, 7.43, 0.54), spot(5.43, 7.94, 0.54), spot(5.43, 7.94, -2.14)])
	}
	clay.quad([spot(4.44, 6.32, 0.081), spot(6.11, 6.32, 0.081), spot(6.11, 7.43, 0.081), spot(4.44, 7.43, 0.081)], {
		shade: 0.66
	})
	sail(clay, spot(6.412, 9.3, -1), spot(5.09, 9.33, -0.91), 0.44)
	mast(clay, spot(5, -1, -1), spot(6.7, 9.3, -1), {isBare: true, long: 3.4, width: 0.37})
	clay.cord(spot(6.7, 9.3, -1), spot(-1, 3.47, 0), 0.049, 0.91)
	sail(clay, spot(2, 4.52, 0.38), spot(6, 6.43, 0.12), 3, 0.93)
	net(clay, spot(5.96, 5.51, 0.64), spot(10.96, 7.36, 0.62), 5.41)
}

// The gate is a thick bulkhead, not a hollow strip the lens can enter: closed at both ends and behind.
function thicken(clay: Clay) {
	for (const block of [
		{back: -0.24, foot: -0.3, front: 0.24, head: 4, left: -REACH, right: -1.04},
		{back: -0.24, foot: -0.3, front: 0.24, head: 4, left: 1.04, right: REACH},
		{back: -0.34, foot: 2.39, front: 0.34, head: 3.3, left: -1.09, right: 1.09}
	]) {
		const first = clay.corners.length / 3
		for (const y of [block.foot, block.head]) {
			clay.hidden(spot(block.left, y, block.back))
			clay.hidden(spot(block.right, y, block.back))
			clay.hidden(spot(block.right, y, block.front))
			clay.hidden(spot(block.left, y, block.front))
		}
		for (const face of [
			[0, 1, 2, 3],
			[4, 5, 6, 7],
			[0, 1, 5, 4],
			[1, 2, 6, 5],
			[2, 3, 7, 6],
			[3, 0, 4, 7]
		] as const) {
			const a = first + face[0]
			const c = first + face[2]
			clay.solid.add(a, first + face[1], c, a, c, first + face[3])
		}
	}
}

export function gate(harbour: Clay) {
	arch(harbour)
	for (const side of [-1, 1]) wall(harbour, side)
	harbour.lamp(spot(0, 0.29, 0.08), 3.7)
	harbour.beam(spot(-1.57, 3.036, -0.02), spot(1.59, 4.412, -0.023), {height: 0.31, shade: 1.42, width: 0.42})
	harbour.beam(spot(-1.57, 3.201, -0.02), spot(1.59, 4.574, -0.023), {height: 0.044, kind: KIND.gilt, width: 0.26})
	for (const side of [-1, 1]) {
		harbour.beam(spot(side * 1.97 - 0.87, -1.7, 0.28), spot(side * 1.97 + 0.19, 3.69 + side * 0.91, 0.16), {
			height: 0.29,
			shade: 1.37,
			width: 0.31
		})
		harbour.beam(spot(side * 2.11 - 0.87, -1.65, 0.24), spot(side * 2.14 + 0.27, 3.51 + side * 0.94, 0.14), {
			height: 0.16,
			shade: 0.71,
			width: 0.26
		})
		harbour.beam(spot(side * 1.43, 0.04, -0.24), spot(side * 1.77, 3.55 + side * 0.92, -0.23), {
			height: 0.21,
			width: 0.28
		})
	}
	nest(harbour)
	for (const side of [-1, 1]) harbour.guard(spot(side * 1.04, 0, 0), spot(side * REACH, 0, 0), 'gate', 4, 0.48)
	harbour.slab([...spot(0, 3.3, 0), 2.18, 0.68, 0.91, 0, 0, 'lintel'])
	thicken(harbour)
}
