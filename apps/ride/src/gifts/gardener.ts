// Flowers spring up ahead: riding through them is faster, and above them warm air holds up a friend.
import {Number} from 'effect'

import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {bloomed} from '#game/effects.ts'
import {VariantId} from '#room/contract.ts'

const WARM = {gravity: 0.65}

export const gardener: Gift = {
	...NOTHING,
	give: (carrier, game) => (figure, dt) => {
		if (figure === carrier) bloomed(game, carrier.rider, dt)
		if (!Number.between(figure.rider.s - carrier.rider.s, {maximum: 40, minimum: -60})) return
		if (Math.abs(figure.rider.x - carrier.rider.x) > 7) return
		if (!figure.rider.air) figure.rider.nudge(12 * dt, 0, 0)
		else if (figure !== carrier && figure.rider.vy < 0 && !figure.rider.hold) figure.rider.bend(WARM)
	},
	id: VariantId.make('gardener'),
	name: 'Gardener'
}
