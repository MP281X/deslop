// Larger than everybody, quicker in a dive, and whoever is touched flies off ahead like a pin.
import type {Gift} from './gift.ts'

import {VariantId} from '#room/contract.ts'

export const bowler: Gift = {
	body: {board: 1, hands: 1, size: 1.35},
	give: carrier => figure => {
		const high = Math.abs(figure.rider.y - carrier.rider.y)
		if (figure !== carrier && figure.rider.apart(carrier.rider) < 5 && high < 4) {
			figure.rider.toss(20, carrier.rider.vs + 14)
		}
	},
	id: VariantId.make('bowler'),
	knack: (rider, dt) => {
		if (!rider.air && rider.hold) rider.nudge(5 * dt, 0, 0)
	},
	name: 'Bowler'
}
