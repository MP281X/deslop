// Wind gusts live on the shared clock so every player sees and hears the same weather.
import {Number, Option} from 'effect'

import {staged} from './hour.ts'

import {larger, smaller, smooth} from '#rules/math.ts'

export const STORM_SEED = 7
export const WIND = {speed: 7, x: 0.87, z: 0.5} as const

// How hard the wind blows, 0 to 1.
export function gustOf(t: number) {
	const puff = smooth(0.5 + 0.5 * Math.sin(t * 0.47 + STORM_SEED) * Math.sin(Number.increment(t * 0.19)), 0.1, 0.9)
	return Option.match(staged.current, {
		onNone: () => puff,
		onSome: sky => smaller(1, 2 * sky.wind * puff + larger(0, Number.decrement(2 * sky.wind)) * (1 - puff))
	})
}
