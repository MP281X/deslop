// A land: how it rolls between two giants, and its colours. The way joins one to the next.
import {Number, Predicate} from 'effect'

import type {Variant} from '#game/variant.ts'
import {mix, smooth} from '#rig/space.ts'

// Everything that repeats, repeats every 256 metres.
const TURN = (2 * Math.PI) / 256

// How high it is x across and s along, u metres into this stretch.
export type Shape = (x: number, u: number, s: number) => number

export type Land = Variant & {
	// One stretch between two giants. `chance` gives a number from 0 to 1, the same on every phone.
	readonly lay: (chance: (n: number) => number) => Shape
	// Metres between a giant and the run-up to the next.
	readonly long: number
	// Six tones of the ground from deep shade to full light, two of its warm patches, two of the tall blades, trunk and leaf of a tree and of an isle.
	readonly paint: Float32Array
	// Four tones of the sky from the top down and the lightest cloud, four clouds from lit to shaded, three far hills, and the haze.
	readonly sky: Float32Array
}

// A line through places and their heights, flat at each. Asked thousands of times a second, so it leaves nothing to clean up.
export type Knot = readonly [place: number, height: number]
export type Knots = readonly Knot[]
export function line(knots: Knots, s: number, n = 1): number {
	const to = knots[n]
	const from = knots[Number.decrement(n)]
	if (Predicate.isUndefined(from)) return 0
	if (Predicate.isUndefined(to) || s <= from[0]) return from[1]
	if (s >= to[0]) return line(knots, s, Number.increment(n))
	return mix(from[1], to[1], (1 - Math.cos(((s - from[0]) / (to[0] - from[0])) * Math.PI)) / 2)
}

// Crests do not run straight across: so far along is the middle of the one that lies here.
export function bend(x: number, s: number) {
	return 5 * Math.sin(x * 0.055 + s * TURN * 3) - 5 * Math.sin(s * TURN * 3)
}

// A valley with banks at its sides, its middle that high.
export function valley(middle: number, x: number, s: number) {
	const away = Math.abs(x)
	const bank =
		smooth(17, 74, away) * (20 + 9 * Math.sin(s * TURN * 2 + (x > 0 ? 1.3 : 4)) + 5 * Math.sin(s * TURN * 5 + x * 0.05))
	return middle * (1 - 0.35 * smooth(20, 90, away)) + bank + 0.006 * x * x * (1 - smooth(20, 60, away))
}

// Hills between two giants: how far apart they are and how high, against those of the meadow. No two stretches roll the same.
export function rolling(wide: number, high: number) {
	return {
		lay: chance => {
			const knots: Knots = [
				[0, 17],
				[38 * wide, (2 + (chance(1) - 0.5) * 4) * high],
				[(76 + (chance(2) - 0.5) * 14) * wide, (19 + (chance(3) - 0.5) * 8) * high],
				[114 * wide, 3]
			]
			return (x, u, s) => valley(line(knots, u + bend(x, s)), x, s)
		},
		long: 114 * wide
	} satisfies Partial<Land>
}
