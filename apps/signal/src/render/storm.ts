// Wind gusts live on the shared clock so every player sees and hears the same weather.
import {Number, Option} from 'effect'

import {staged} from './hour.ts'

import {larger, smaller} from '#rules/math.ts'
import {gustAt} from '#rules/weather.ts'

// How hard the wind blows, 0 to 1.
export function gustOf(t: number) {
	const puff = gustAt(t)
	return Option.match(staged.current, {
		onNone: () => puff,
		onSome: sky => smaller(1, 2 * sky.wind * puff + larger(0, Number.decrement(2 * sky.wind)) * (1 - puff))
	})
}
