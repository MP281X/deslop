// Thumb up, the cape spreads into wings and you sink slowly.
import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {VariantId} from '#room/contract.ts'

const SINKS = {gravity: 0.6}

export const glide: Gift = {
	...NOTHING,
	id: VariantId.make('glide'),
	knack: rider => {
		if (!rider.air || rider.hold) return
		if (rider.vy < 8) rider.spread()
		if (rider.vy < 0) rider.bend(SINKS)
	},
	name: 'Glide'
}
