// Ribbons to everybody near: who is behind is pulled along, and when this one takes off, so do they.
import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How long a ribbon is.
const LONG = 26
const KITE = {gravity: 0.45}

export const pull: Gift = {
	...NOTHING,
	give: (carrier, game) => (figure, dt) => {
		const behind = carrier.rider.s - figure.rider.s
		if (figure === carrier || figure.isTied() || figure.under.until > game.time) return
		if (figure.rider.apart(carrier.rider) > LONG || Math.abs(figure.rider.y - carrier.rider.y) > LONG) return
		figure.tie(carrier)
		// Everybody on a ribbon makes the one in front faster.
		if (!carrier.rider.air) carrier.rider.nudge(3.5 * dt, 0, 0)
		if (!figure.rider.air && carrier.rider.leaps()) {
			figure.rider.toss(carrier.rider.vy * 0.92, carrier.rider.vs * 0.96)
		}
		if (behind < 2) return
		figure.rider.nudge(clamp((carrier.rider.vs - figure.rider.vs + (behind - 7) * 0.5) * 1.5, 0, 30) * dt, 0, 0)
		if (figure.rider.vy < 0 && !figure.rider.hold && carrier.rider.y > figure.rider.y - 4) figure.rider.bend(KITE)
	},
	id: VariantId.make('pull'),
	name: 'Pull'
}
