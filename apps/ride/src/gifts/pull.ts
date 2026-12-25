// Ribbons to everybody near: who is behind is pulled along, and when this one takes off, so do they.
import {NOTHING} from './gift.ts'
import type {Gift} from './gift.ts'

import {hauled} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How long a ribbon is.
const LONG = 26
const KITE = {gravity: 0.45}

function reaches(from: Figure, to: Figure) {
	return from.rider.apart(to.rider) < LONG && Math.abs(from.rider.y - to.rider.y) < LONG
}

// On another ribbon, off to catch somebody, or at a friend's hands, who needs none then.
function isTaken(figure: Figure, now: number) {
	return figure.isTied() || figure.under.until > now || figure.isStruck(now)
}

export const pull: Gift = {
	...NOTHING,
	give: (carrier, game) => (figure, dt) => {
		if (figure === carrier) {
			// Everybody on a ribbon makes the one in front faster.
			for (const friend of game.figures) {
				if (friend !== carrier && !carrier.rider.air && reaches(carrier, friend)) carrier.rider.nudge(10 * dt, 0, 0)
			}
			return
		}
		const behind = carrier.rider.s - figure.rider.s
		if (isTaken(figure, game.time) || !reaches(carrier, figure)) return
		figure.tie(carrier)
		if (!figure.rider.air && carrier.rider.leaps()) {
			figure.rider.toss(carrier.rider.vy * 0.92, carrier.rider.vs * 0.96)
		}
		if (behind < 2) return
		const force = clamp((carrier.rider.vs - figure.rider.vs + (behind - 7) * 0.5) * 1.5, 0, 30)
		figure.rider.nudge(force * dt, 0, 0)
		if (force > 6) hauled(game, figure, carrier, dt)
		if (figure.rider.vy < 0 && !figure.rider.hold && carrier.rider.y > figure.rider.y - 4) figure.rider.bend(KITE)
	},
	id: VariantId.make('pull'),
	name: 'Pull'
}
