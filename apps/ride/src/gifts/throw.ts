// Springs in the legs: this one, and whoever is thrown up near it, goes higher, and whoever rides beside it jumps when it does.
import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {tossed} from '#game/effects.ts'
import {VariantId} from '#room/contract.ts'

const HIGHER = {spring: 1.3}
const JUMPS = {lift: 1.5, spring: 1.3}

export const toss: Gift = {
	...NOTHING,
	give: (carrier, game) => {
		const jump = {isOn: false}
		return figure => {
			if (figure === carrier) {
				if (carrier.rider.leaps() && !jump.isOn) tossed(game, carrier.rider)
				jump.isOn = carrier.rider.air
				return
			}
			if (figure.rider.apart(carrier.rider) > 11) return
			figure.rider.bend(HIGHER)
			if (!figure.rider.air && carrier.rider.leaps()) figure.rider.toss(carrier.rider.vy, carrier.rider.vs * 0.9)
		}
	},
	id: VariantId.make('throw'),
	knack: rider => {
		rider.bend(JUMPS)
	},
	name: 'Throw'
}
