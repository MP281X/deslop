// Landing on a friend throws you up, and gives them a push.
import {Array, Number, Option, pipe} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import {hopped} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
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

class Throw extends Rule {
	override readonly hear = (figure: Figure) => {
		figure.carried(this.game.time)
	}

	override readonly step = (figure: Figure) => {
		if (figure.rode <= 5 || Option.isSome(figure.rider.on) || figure.isStruck(this.game.time)) return
		pipe(
			this.game.carriers(figure),
			Array.findFirst(friend => lands(figure.rider, friend.rider)),
			Option.map(friend => {
				figure.rider.hurry()
				this.game.pilot.launch(figure.rider, 30)
				figure.somersault()
				friend.carried(this.game.time)
				hopped(this.game, figure.rider)
				this.game.jolt(0.25)
				this.game.tell(figure, Word.make({rule: id, to: friend.place, values: []}))
			})
		)
	}
}

export const throwUp: RuleKind = {id, name: 'Throw', rule: game => new Throw(game)}
