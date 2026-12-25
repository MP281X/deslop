// A deep winding gully of red rock. It turns under you, so you swing up its walls; come down a wall with the thumb down and you are fast.
import {Option} from 'effect'

import {BARE} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {mix, smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// One bend to each side is so long, and swings so far.
const BENDS = 172
const SWING = 17

// The wall bends over into the flat top.
function soft(below: number) {
	if (below > 12) return below
	return below < -12 ? 0 : (below + 12) ** 2 / 48
}

export const canyon: Land = {
	brief: 280,
	fall: -160,
	grass: [0.4, 0.2, 0.3],
	grows: {close: 0.22, floats: 0.24, kinds: ['stone0', 'stone1']},
	id: VariantId.make('canyon'),
	lay: (chance, long) => {
		const side = chance(1) > 0.5 ? SWING : -SWING
		function middle(u: number) {
			return smooth(30, 110, u) * (1 - smooth(long - 100, long - 15, u)) * side * Math.sin((u / BENDS) * 2 * Math.PI)
		}
		return {
			...BARE,
			line: (_, u) => -0.8 * middle(u + 25),
			seam: Option.some(u => -0.7 * middle(u + 12)),
			shape: (x, u, s) => {
				const away = Math.abs(x - middle(u))
				const rim = 40 + 6 * Math.sin(s * 0.03 + (x > 0 ? 1 : 0))
				const wall = away < 26 ? 0.034 * away * away : 23 + (away - 26) * 1.77
				return mix(9, 1, smooth(0, 60, u)) + 3.5 * Math.cos(u * 0.083) + rim - soft(rim - wall)
			}
		}
	},
	long: 480,
	name: 'Canyon',
	paint: colours(
		'#4a1f3d #74283f #a23a3f #cf5a45 #ee8a5e #ffc49a #8f3a5c #d9694f #6b2238 #ff8f33 #291f2e #c74c33 #b9523a #f2a06d'
	),
	sky: colours(
		'#572b70 #994075 #db636b #fa9c70 #ffd694 #ffedbd #ffbd85 #eb807a #9e5780 #663d75 #80476b #5c335c #b86670 #f2ad8f'
	),
	steep: [0.95, 1.35],
	wide: 42
}
