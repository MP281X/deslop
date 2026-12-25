// A large board that springs: this one, and whoever is thrown up near it, goes higher, and whoever rides beside it jumps when it does.
import type {Gift} from './gift.ts'

import {tossed} from '#game/effects.ts'
import {VariantId} from '#room/contract.ts'

const HIGHER = {spring: 1.3}
const JUMPS = {lift: 1.5, spring: 1.3}

export const toss: Gift = {
	body: {board: 1.5, hands: 1, size: 1},
	give: (carrier, game) => {
		const jump = {at: -1}
		return figure => {
			if (figure === carrier) {
				if (!carrier.rider.leaps()) return
				if (game.time - jump.at > 0.4 && game.isNear(carrier)) tossed(game, carrier.rider, carrier)
				jump.at = game.time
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
