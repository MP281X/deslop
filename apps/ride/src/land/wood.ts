// A dark wood of great soft caps. Come down on one and it throws you up, the harder the higher; from each you can reach another left or right.
import {Array, Number, Option} from 'effect'

import {BARE, TURN, through} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Rows of caps are so far apart, the first one so far along. A great cap stands near the middle, a small one on the other side.
const APART = 62
const FIRST = 58

export const wood: Land = {
	brief: 200,
	fall: -80,
	grass: [0.7, 0.8, 0.8],
	grows: {close: 0.58, floats: 0, kinds: ['tree1', 'tree0', 'tree1']},
	id: VariantId.make('wood'),
	lay: (chance, long) => {
		const rows = Math.ceil((long - 60 - FIRST) / APART)
		const spots = Array.makeBy(rows, n => (chance(n) > 0.5 ? 1 : -1) * (6 + 5 * chance(n + 20)))
		function spot(n: number) {
			return spots[n] ?? 0
		}
		return {
			...BARE,
			caps: Array.flatMap(spots, (x, n) => [
				{r: 7.5, u: FIRST + n * APART, up: 5, x},
				{r: 6, u: FIRST + n * APART + 22, up: 8, x: -Math.sign(x) * (13 + 5 * chance(n + 40))}
			]),
			// To the next great cap, but not to the one right ahead.
			line: (_, u) => spot(Number.max(0, Math.ceil((u + 14 - FIRST) / APART))),
			seam: Option.some(u => through(spot, APART, u - FIRST)),
			shape: (x, u, s) => {
				const away = Math.abs(x)
				const n = Number.round((u + 10 - FIRST) / APART, 0)
				const d = u - FIRST - n * APART
				// A small mound in front of each great cap lifts you onto it.
				const mound =
					n < rows ? smooth(-26, -9, d) * (1 - smooth(-9, -3, d)) * (1 - smooth(3, 8, Math.abs(x - spot(n)))) : 0
				const bank = 17 + 8 * Math.sin(s * TURN * 3 + (x > 0 ? 0 : 2)) + 4 * Math.sin(s * TURN * 7)
				const roll = 4 * Math.cos(u * 0.071) * (1 - smooth(long - 60, long, u))
				return 4.4 * mound + 5 + roll + 0.004 * Number.min(away, 70) ** 2 + smooth(22, 70, away) * bank
			}
		}
	},
	long: 440,
	name: 'Wood',
	paint: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the ground is a painting, no colour of the interface
		'#14323c #1b4244 #28584a #3f7650 #79a055 #cfc873 #a34a6b #e4688a #5c2f4c #e4688a #3b3550 #2f6b5a #6b5f78 #4f8a5c'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#0f3b45 #1a5558 #337a70 #7db592 #dfeebc #f2f7d6 #c9e3b8 #8fbfa3 #5f978c #3f7a78 #2f6b66 #24554f #5d9787 #8fc2a2'
	),
	steep: [1.3, 1.75],
	wide: 26
}
