// Green hills, and on every crest a horn of grass on one side: leave the hill over it and you fly far higher.
import {Array, Number, Option, Tuple} from 'effect'

import {BARE, line, through, valley} from './land.ts'
import type {Knots, Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Crests are that far apart, the last one about forty metres before the end.
const APART = 78
// How far off the middle a horn stands, and how high, long and wide it is.
const HORN = {high: 9, long: 26, wide: 8, x: 12} as const

export const meadow: Land = {
	brief: 274,
	fall: 0,
	grass: [1, 1, 1],
	grows: {close: 0.58, floats: 0.4, kinds: ['tree0', 'tree1', 'tree2']},
	id: VariantId.make('meadow'),
	lay: (chance, long) => {
		const crests = Number.round((long - 40) / APART, 0)
		const roll: Knots = [
			[0, 17],
			...Array.flatMap(Array.range(1, crests), n => [
				Tuple.make((n - 0.5) * APART, 2 + chance(n + 20) * 2),
				Tuple.make(n * APART, 18 + chance(n + 40) * 3)
			]),
			[long, 3]
		]
		const horns = Array.makeBy(Number.increment(crests), n => (chance(n) > 0.5 ? HORN.x : -HORN.x))
		function horn(n: number) {
			return horns[n] ?? 0
		}
		return {
			...BARE,
			line: (_, u) => horn(Math.ceil(u / APART)),
			seam: Option.some(u => through(horn, APART, u)),
			shape: (x, u, s) => {
				const n = Number.round(u / APART, 0)
				const d = u - n * APART
				const hill = valley(line(roll, u + 5 * Math.sin(x * 0.055 + u * 0.07)), x, s)
				if (!Number.between(n, {maximum: crests, minimum: 1}) || d < -HORN.long || d > 13) return hill
				const across = 1 - smooth(HORN.wide * 0.15, HORN.wide * 1.25, Math.abs(x - horn(n)))
				return hill + HORN.high * smooth(-HORN.long, 0, d) * (1 - smooth(1, 13, d)) * across
			}
		}
	},
	long: 430,
	name: 'Meadow',
	paint: colours(
		'#1a4f36 #246234 #367a30 #5e9e2e #9ec433 #d6d445 #f59933 #fcc24c #b85721 #ffb847 #804730 #5c9c33 #a1664a #73b038'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#2b57bd #4073d9 #578ff0 #8fbffa #fcdebd #fff2d6 #ffcfad #ccb8de #9494cf #6973b5 #5c949e #477d80 #73a8a8 #99bff2'
	),
	steep: [1.3, 1.75],
	wide: 26
}
