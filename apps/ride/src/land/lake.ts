// A long lake between the hills. Dive under and it throws you out again; small islands on one side are ramps, white springs on the other throw you higher.
import {Array, Function, Option, Result, pipe} from 'effect'

import {BARE, TURN} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {mix, smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

const DEEP = -17
// Islands and springs: how far along, and how far to their side.
const ISLES = [
	[112, 13],
	[196, -13],
	[280, 12]
] as const
const SPRINGS = [
	[136, -12],
	[222, 13],
	[312, -11]
] as const
// Nothing stands so near the far shore.
const SHORE = 130

type Isle = {readonly u: number; readonly x: number}

// How much of an island is here: a ramp on the way along, and a steep end.
function raised(isles: readonly Isle[], x: number, u: number) {
	const sum = {high: 0}
	for (const isle of isles) {
		const d = u - isle.u
		if (d > -46 && d < 24) {
			sum.high += (1 - smooth(5, 15, Math.abs(x - isle.x))) * smooth(-46, 0, d) * (1 - smooth(1, 24, d))
		}
	}
	return sum.high
}

export const lake: Land = {
	brief: 270,
	fall: 0,
	grass: [0.95, 1, 0.7],
	grows: {close: 0.4, floats: 0.3, kinds: ['tree0', 'tree2']},
	id: VariantId.make('lake'),
	lay: (chance, long) => {
		const side = chance(9) > 0.5 ? 1 : -1
		const phase = chance(3) * 6
		// Nothing stands near the far shore.
		const isles = Array.filterMap(ISLES, (isle, n) =>
			isle[0] < long - SHORE
				? Result.succeed({u: isle[0] + (chance(n) - 0.5) * 16, x: isle[1] * side})
				: Result.failVoid
		)
		const springs = Array.filterMap(SPRINGS, (spring, n) =>
			spring[0] < long - SHORE
				? Result.succeed({r: 7.5, u: spring[0] + (chance(n + 20) - 0.5) * 14, x: spring[1] * side})
				: Result.failVoid
		)
		return {
			...BARE,
			line: (_, u) =>
				pipe(
					springs,
					Array.findFirst(spring => u < spring.u + 4),
					Option.match({onNone: Function.constant(0), onSome: spring => spring.x})
				),
			pools: [{from: 0, level: 0, to: long}],
			shape: (x, u, s) => {
				const away = Math.abs(x)
				const shore = 46 + 9 * Math.sin(u * 0.021 + (x > 0 ? 1 : 3) + phase) + 5 * Math.sin(u * 0.05 + (x > 0 ? 2 : 0))
				const bank = smooth(shore - 26, shore + 34, away) * (38 + 9 * Math.sin(s * TURN * 3 + (x > 0 ? 1 : 4)))
				// From one shore down to the bed, and up the other.
				const end = long - 90
				const rise = mix(DEEP, 13, smooth(end, end + 70, u)) - 10 * smooth(end + 70, long + 2, u)
				return (u > end ? rise : mix(16, DEEP, smooth(0, 58, u))) + bank + raised(isles, x, u) * (7.5 - DEEP)
			},
			springs
		}
	},
	long: 450,
	name: 'Lake',
	paint: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the ground is a painting, no colour of the interface
		'#053645 #084f59 #0d7373 #269e85 #73c987 #c9e88f #d6306b #f76b80 #7a1a52 #f26680 #57334c #0d6b66 #805266 #de5c7a'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#3d80a3 #6ba1ab #adc4a3 #edde99 #ffedbd #fff7d6 #ffd699 #f0ad8f #bd8a94 #807594 #709e8a #4c807a #9ebd8f #eddb9e'
	),
	steep: [1.3, 1.75],
	wide: 26
}
