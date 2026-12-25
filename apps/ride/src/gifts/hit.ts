// Fists of iron: hearts break sooner, a dive burns, and a hard landing sends a wave through the ground that throws up everybody it reaches.
import {Number} from 'effect'

import type {Gift} from './gift.ts'

import {burned, ringed} from '#game/effects.ts'
import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

const SOONER = {fast: 0.84}
// How far the wave runs, how fast, and how hard one has to land for it.
const REACH = 24
const PACE = 70
const HARD = 15

export const hit: Gift = {
	body: {board: 1, hands: 3, size: 1},
	give: (carrier, game) => {
		const wave = {began: -9, up: 0}
		return (figure, dt) => {
			const far = (game.time - wave.began) * PACE
			if (figure === carrier) {
				if (carrier.rider.air && carrier.rider.hold && carrier.rider.vy < -18) burned(game, carrier, dt)
				if (carrier.rider.landed < HARD || far < PACE) return
				wave.began = game.time
				wave.up = clamp(HARD + (carrier.rider.landed - HARD) * 0.55, HARD, 44)
				if (game.isNear(carrier)) ringed(game, carrier.rider, PACE)
				return
			}
			if (!Number.between(far, {maximum: REACH, minimum: figure.rider.apart(carrier.rider)})) return
			// A spread cape catches it high above the ground too.
			if (figure.rider.air && (!figure.rider.open || figure.rider.y > carrier.rider.y + 28)) return
			figure.rider.toss(wave.up, figure.rider.vs + 5)
		}
	},
	id: VariantId.make('hit'),
	knack: rider => {
		rider.bend(SOONER)
	},
	name: 'Hit'
}
