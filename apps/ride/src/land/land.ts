// A land: how it rolls between two giants, and its colours. The way joins one to the next.
import {Number, Option, Predicate} from 'effect'

import type {Variant} from '#game/variant.ts'
import {mix, smooth} from '#rig/space.ts'

// How high the water stands where there is none, and how far across one gets if the land says nothing else.
export const DRY = -1e9
export const WIDE = 26

// Everything that repeats, repeats every 256 metres.
export const TURN = (2 * Math.PI) / 256

// How high it is x across and s along, u metres into this stretch.
export type Shape = (x: number, u: number, s: number) => number

// Whoever touches a soft cap is thrown up. A spring throws a swimmer out of the water. Both by the place of their middle, along, across and up, and how wide they are.
export type Cap = {readonly r: number; readonly s: number; readonly x: number; readonly y: number}
export type Spring = {readonly r: number; readonly s: number; readonly x: number}
// A road of wind from one place to another, and where its middle is in between.
export type Wind = {
	readonly from: number
	readonly to: number
	readonly x: (s: number) => number
	readonly y: (s: number) => number
}

// The ground between two giants. Everything along it is counted in metres u from its beginning; `up` is above the ground there.
export type Laid = {
	readonly caps: readonly {readonly r: number; readonly u: number; readonly up: number; readonly x: number}[]
	// How far across a good rider goes.
	readonly line: (x: number, u: number) => number
	readonly pools: readonly {readonly from: number; readonly level: number; readonly to: number}[]
	// Where the bright band runs. Without it the band winds by itself, and makes way for water.
	readonly seam: Option.Option<(u: number) => number>
	readonly shape: Shape
	readonly springs: readonly {readonly r: number; readonly u: number; readonly x: number}[]
	readonly winds: readonly {readonly long: number; readonly u: number; readonly up: number; readonly x: number}[]
}

// Nothing but ground.
export const BARE = {caps: [], pools: [], seam: Option.none(), springs: [], winds: []} satisfies Partial<Laid>

export type Land = Variant & {
	// Metres of its own ground before every other giant, and before those in between.
	readonly brief: number
	// Metres it goes down from its first giant to its last.
	readonly fall: number
	// How high its grass grows, how much of it, and how much of that is gold, each 0 to 1.
	readonly grass: readonly [high: number, much: number, gold: number]
	// What stands beside the way: which figures, how close to each other, and how many stones float above.
	readonly grows: {readonly close: number; readonly floats: number; readonly kinds: readonly string[]}
	// One stretch of so many metres. `chance` gives a number from 0 to 1, the same on every phone.
	readonly lay: (chance: (n: number) => number, long: number) => Laid
	readonly long: number
	// Six tones of the ground from deep shade to full light, two of its warm patches, two of the tall blades, trunk and leaf of a tree and of an isle.
	readonly paint: Float32Array
	// Four tones of the sky from the top down and the lightest cloud, four clouds from lit to shaded, three far hills, and the haze.
	readonly sky: Float32Array
	// From which slope on it is bare rock: not yet, and all of it.
	readonly steep: readonly [grass: number, rock: number]
	// How far across one gets.
	readonly wide: number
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

// Between two places, so many metres apart, a line across goes over in a soft curve.
export function through(at: (n: number) => number, apart: number, u: number) {
	const n = Math.floor(u / apart)
	return mix(at(n), at(Number.increment(n)), smooth(0.15, 0.85, u / apart - n))
}
