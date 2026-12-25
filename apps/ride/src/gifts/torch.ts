// Always on fire, and whoever is close burns along: burning is all a heart asks for.
import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {burned} from '#game/effects.ts'
import {VariantId} from '#room/contract.ts'

const BURNS = {fast: 0}

export const torch: Gift = {
	...NOTHING,
	give: (carrier, game) => (figure, dt) => {
		if (figure.rider.apart(carrier.rider) > 30) return
		figure.rider.bend(BURNS)
		burned(game, figure, dt)
	},
	id: VariantId.make('torch'),
	name: 'Torch'
}
