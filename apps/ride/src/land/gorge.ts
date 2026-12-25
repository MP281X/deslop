// A deep valley between tall stones, with roads of wind that begin at the bottom and climb out of it. Thumb up inside the wind and it carries you; press and you fall out of it, where you want.
import {Array, Function, Number, Option, Result, pipe} from 'effect'

import {BARE, TURN, through} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {mix, smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

const DEEP = -30
// Where a road of wind begins, and how long it is.
const ROADS = [
	[92, 150],
	[200, 150],
	[308, 140]
] as const
// Tall stones stand so far apart.
const STONES = 64

export const gorge: Land = {
	brief: 300,
	fall: -240,
	grass: [0.7, 0.7, 0.7],
	grows: {close: 0.24, floats: 0.85, kinds: ['tree2', 'tree2', 'stone0']},
	id: VariantId.make('gorge'),
	lay: (chance, long) => {
		const roads = Array.filterMap(ROADS, (road, n) => {
			const x = chance(n + 20) > 0.5 ? 12 : -12
			return road[0] + road[1] < long - 50
				? Result.succeed({long: road[1], u: road[0], up: 34 + 16 * chance(n + 60), x})
				: Result.failVoid
		})
		const stones = Array.flatMap(Array.range(1, Math.floor((long - 60) / STONES)), n =>
			Array.map([-1, 1], side => ({
				high: 34 + 34 * chance(n * 2 + side + 70),
				u: n * STONES + (chance(n * 2 + side + 9) - 0.5) * 24,
				x: side * (50 + 14 * chance(n * 2 + side + 40))
			}))
		)
		return {
			...BARE,
			line: (_, u) =>
				pipe(
					roads,
					Array.findFirst(road => u < road.u + 90),
					Option.match({
						onNone: Function.constant(0),
						onSome: road => road.x * Math.cos((Number.max(0, u + 20 - road.u) / road.long) * Math.PI)
					})
				),
			// From the mouth of one road to the next.
			seam: Option.some(u => through(n => roads[n]?.x ?? 0, 108, u - 92)),
			shape: (x, u, s) => {
				const away = Math.abs(x)
				const side = 0.006 * Number.min(away, 48) ** 2 + smooth(22, 60, away) * 15
				const back = smooth(76, 130, away) * (17 + 13 * Math.sin(s * TURN * 3 + (x > 0 ? 1 : 4)))
				// Down into the valley, over its soft waves, and out again.
				const end = long - 115
				const way = u > end ? mix(DEEP, 5, smooth(end, end + 91, u)) : mix(17, DEEP, smooth(18, 84, u))
				const waves = 7 * Math.cos((u - 90) * 0.0785) * smooth(60, 110, u) * (1 - smooth(end, end + 70, u))
				const ragged = 2 * Math.sin(u * 0.4) * Math.sin(x * 0.5)
				return Array.reduce(away < 30 ? [] : stones, way + waves + side + back, (high, stone) =>
					Math.abs(stone.u - u) > 20
						? high
						: high + stone.high * (1 - smooth(9, 17, Math.hypot(u - stone.u, x - stone.x) + ragged))
				)
			},
			winds: roads
		}
	},
	long: 520,
	name: 'Gorge',
	paint: colours(
		'#2b2154 #422b6b #6b3d8a #9e59a6 #d48abd #f5c7d1 #edad29 #fcd957 #9e661f #fcd152 #473352 #336b6b #664c6b #528c75'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#1f3d99 #3357bd #5c7ae0 #a8adf5 #ffdbd1 #fff5e6 #ffd1c7 #dbadd6 #9e85c7 #6b61a8 #8075b2 #665c99 #998fc7 #c2c2f5'
	),
	steep: [0.9, 1.3],
	wide: 30
}
