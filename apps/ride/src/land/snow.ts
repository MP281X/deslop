// A white mountain, all the way down: steep faces and flat shelves with a lip. Leave over the lip and come down on the next face, not on the shelf.
import {Array, Number, Option} from 'effect'

import {BARE, TURN, through} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Shelves are so far apart, their lip so high, and higher on one side. The mountain falls anyway; `gather` is what the face has more of it than the shelf.
const SHELF = {gather: 20, lip: 7, long: 118, slant: 0.3, uneven: 1.2} as const

export const snow: Land = {
	brief: 340,
	fall: 480,
	grass: [0, 0, 0.25],
	grows: {close: 0.42, floats: 0.2, kinds: ['pine', 'pine', 'pine', 'stone0']},
	id: VariantId.make('snow'),
	lay: (chance, long) => {
		// More of them than a stretch has.
		const sides = Array.makeBy(8, n => (chance(n) > 0.5 ? 1 : -1))
		function lip(n: number) {
			return sides[n] ?? 1
		}
		return {
			...BARE,
			line: (_, u) => 13 * lip(Math.floor((u + 20) / SHELF.long)),
			seam: Option.some(u => through(n => 11 * lip(n), SHELF.long, u - 0.8 * SHELF.long)),
			shape: (x, u, s) => {
				const p = (u + SHELF.slant * x * Math.sin(Number.increment(u * 0.0085))) / SHELF.long
				const at = p - Math.floor(p)
				const go = smooth(70, 160, u) * (1 - smooth(long - 110, long - 15, u))
				const edge = Number.increment(SHELF.uneven * Math.tanh(x / 8) * lip(Math.floor(p)))
				const face = SHELF.gather * (at - smooth(0, 0.62, at))
				const lips = SHELF.lip * edge * smooth(0.68, 0.93, at) * (1 - smooth(0.935, 1, at))
				const bank = smooth(26, 90, Math.abs(x)) * (30 + 10 * Math.sin(s * TURN * 3 + x * 0.03))
				return 12 - 8 * smooth(0, 100, u) + (face + lips) * go + bank
			}
		}
	},
	long: 600,
	name: 'Snow',
	paint: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the ground is a painting, no colour of the interface
		'#214578 #3669a1 #6ba1cf #abd4eb #def0f7 #fafaf2 #f59e6b #fccc9e #804c42 #f2a361 #4c3d4c #296170 #6b5c6b #b8dbe6'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#084a7a #0d6699 #248cba #80ccde #f7f0d6 #fffaeb #fcdecc #c7d1eb #80a8d1 #477aad #80adcc #5c8ab2 #b2d6e6 #b8e0f2'
	),
	steep: [2.4, 3.2],
	wide: 30
}
