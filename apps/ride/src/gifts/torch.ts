// Always on fire, and whoever comes close burns along for a while: burning is all a heart asks for.
import {Array, Function} from 'effect'

import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {burned} from '#game/effects.ts'
import {PLACES, VariantId} from '#room/contract.ts'

const BURNS = {fast: 0}

export const torch: Gift = {
	...NOTHING,
	give: (carrier, game) => {
		// Until when each rider burns.
		const until: number[] = Array.map(PLACES, Function.constant(-1))
		return (figure, dt) => {
			if (figure.rider.apart(carrier.rider) < 12) until[figure.place] = game.time + 5
			if ((until[figure.place] ?? 0) < game.time) return
			figure.rider.bend(BURNS)
			burned(game, figure.rider, dt)
		}
	},
	id: VariantId.make('torch'),
	name: 'Torch'
}
