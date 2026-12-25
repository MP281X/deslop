// Landing on a friend throws you up, and gives them a push.
import {Array, Number, Option, pipe} from 'effect'

import type {RuleKind} from './rule.ts'

import {hopped} from '#game/effects.ts'
import type {Rider} from '#game/rider.ts'
import {VariantId, Word} from '#room/contract.ts'

const id = VariantId.make('throw')

// How near is near enough: so many times a friend's reach.
export function lands(rider: Rider, friend: Rider, reach = 1) {
	return (
		rider.air &&
		rider.vy < 2 &&
		rider.thrown > 0.5 &&
		Math.abs(friend.s - rider.s) < 4 * reach &&
		Math.abs(friend.x - rider.x) < 3.2 * reach &&
		Number.between(rider.y - friend.y, {maximum: 4.5, minimum: 0.4})
	)
}

export const throwUp: RuleKind = {
	id,
	name: 'Throw',
	rule: game => ({
		computer: Option.none(),
		hear: figure => {
			figure.carried(game.time)
		},
		step: figure => {
			if (figure.rode <= 5) return
			// Before a giant one has to come down on only people throw.
			const isLow = game.giants.next(figure.rider.s).isLow(figure.rider)
			pipe(
				game.others(figure),
				Array.findFirst(friend => lands(figure.rider, friend.rider) && (!isLow || game.isPerson(friend.place))),
				Option.map(friend => {
					game.pilot.launch(figure.rider)
					figure.somersault()
					friend.carried(game.time)
					hopped(game, figure.rider)
					game.tell(figure, Word.make({rule: id, to: friend.place, values: []}))
				})
			)
		}
	})
}
