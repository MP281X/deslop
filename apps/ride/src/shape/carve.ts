// Hard pieces from corners: rings, slabs, poles and fins, and where on the sheet of gear the paint of each stuff lies.
import {Array, Function, Number, Tuple} from 'effect'

import type {Pile, PolyOptions, Uv} from './pile.ts'

import {clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const TAU = Math.PI * 2
// How many metres the sheet of gear is high.
export const GEAR_HIGH = 2.4

// Painted in the friend's own colour.
export const OWN: Vec3 = [-1, 0, 0]
export const WHITE: Vec3 = [1, 1, 1]
// The dark between the blocks.
export const NIGHTY: Vec3 = [0.42, 0.4, 0.5]
export const DUSK: Vec3 = [0.62, 0.58, 0.68]

export function onSheet(x: number, y: number): Uv {
	return [x, GEAR_HIGH - y]
}

function sideways(p: Vec3, n: Vec3) {
	return Math.abs(n[0]) > 0.6 ? p[2] : p[0]
}

function upwards(p: Vec3, n: Vec3) {
	return Math.abs(n[1]) > 0.7 ? p[2] : p[1]
}

export function concrete(p: Vec3, n: Vec3) {
	return onSheet(2.1 + clamp(sideways(p, n), -0.27, 0.27), 0.34 - clamp(upwards(p, n), -0.28, 0.3))
}

export function felt(p: Vec3, n: Vec3) {
	return onSheet(0.9 + sideways(p, n), 0.45 - p[1])
}

export function leather(p: Vec3, n: Vec3) {
	return onSheet(0.9 + sideways(p, n), 2.15 - upwards(p, n))
}

export function steel(p: Vec3) {
	return onSheet(1.5 + p[0] + p[1], 2.32 - p[2] * 0.3)
}

// Eight corners round y, the edges cut off.
export function eight(y: number, w: number, d: number, cut = 0.34, z = 0): readonly Vec3[] {
	const a = 1 - cut
	return Array.map(
		[
			[1, a],
			[a, 1],
			[-a, 1],
			[-1, a],
			[-1, -a],
			[-a, -1],
			[a, -1],
			[1, -a]
		] as const,
		c => Tuple.make(c[0] * w, y, c[1] * d + z)
	)
}

// Corners round z.
export function ring(z: number, w: number, d = w, n = 6, from = 0): readonly Vec3[] {
	return Array.makeBy(n, i => Tuple.make(Math.cos((i / n) * TAU + from) * w, Math.sin((i / n) * TAU + from) * d, z))
}

// A slab with its corners cut off: middle, size, cut.
export function slab(pile: Pile, middle: Vec3, size: Vec3, cut: number, look: PolyOptions = {}) {
	const w = size[0] / 2
	const h = size[1] / 2
	const d = size[2] / 2
	function at(y: number, x: number, z: number, q: number) {
		return Array.map(
			[
				[x, z - q],
				[x - q, z],
				[q - x, z],
				[-x, z - q],
				[-x, q - z],
				[q - x, -z],
				[x - q, -z],
				[x, q - z]
			] as const,
			p => Tuple.make(middle[0] + p[0], middle[1] + y, middle[2] + p[1])
		)
	}
	pile.loft(
		[
			at(-h, w - cut, d - cut, cut * 0.7),
			at(cut - h, w, d, cut),
			at(h - cut, w, d, cut),
			at(h, w - cut, d - cut, cut * 0.7)
		],
		concrete,
		look
	)
}

export function pole(pile: Pile, from: number, to: number, r: number) {
	pile.loft([ring(from, r, r * 1.25), ring(to, r * 0.94, r * 1.18)], p => onSheet(0.3 + p[0] + p[1], 2.1 - p[2]), {
		pen: 0.8
	})
}

export function band(pile: Pile, z: number, r: number, long = 0.022, tint = OWN) {
	pile.loft([ring(z - long, r, r * 1.2), ring(z + long, r, r * 1.2)], concrete, {pen: 0.7, tint})
}

// Two outlines a little apart, and the rim between them.
export function plate(
	pile: Pile,
	front: readonly Vec3[],
	back: readonly Vec3[],
	sides: readonly (readonly number[])[],
	look: PolyOptions
) {
	pile.poly(
		[...front, ...back],
		[
			...sides,
			...Array.map(sides, side => Array.map(side, i => i + front.length)),
			...Array.makeBy(front.length, i => {
				const next = Number.increment(i) % front.length
				return [i, next, front.length + next, front.length + i]
			})
		],
		concrete,
		look
	)
}

// A flat thing with a thickness, seen from the side.
export function fin(pile: Pile, outline: readonly Vec3[], w: number, tint = OWN) {
	plate(
		pile,
		Array.map(outline, p => Tuple.make(p[0] + w, p[1], p[2])),
		Array.map(outline, p => Tuple.make(p[0] - w, p[1], p[2])),
		[Array.makeBy(outline.length, Function.identity)],
		{pen: 0.8, soft: 0.8, tint}
	)
}
