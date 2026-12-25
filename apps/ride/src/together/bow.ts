// A bow in the sky that all of you build: every heart puts a band in it, in the colour of whoever broke it. The fourth giant, the last of its land, ends it: break that one too and the bow opens, and all fly through it side by side, the longer the more bands it had. Ride past and it falls apart.
import {Array, Number, Option} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import type {Figure} from '#game/figure.ts'
import type {Game} from '#game/game.ts'
import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'
import type {Won} from '#room/contract.ts'

// The way through the open bow, in metres a second.
const PACE = 60
// So many giants to a bow, as to a land.
const ROUND = 4
export const BOW = VariantId.make('bow')

// Which bow stands here, by the number of its first giant.
export function bowAt(game: Game, s: number) {
	const next = game.giants.next(s).n
	return next - (game.land.nth(next) % ROUND)
}

// Its bands so far, the first one first.
export function bandsOf(game: Game, first: number): readonly Won[] {
	return Array.filter(game.won, won => won.giant >= first && won.giant < first + ROUND)
}

class Bow extends Rule {
	// Hand in hand, from left to right by their places, as far apart as two hands reach. Nobody dives now: a held thumb only leans, and with it all of them.
	override readonly pull = (figure: Figure, dt: number) => {
		if (Option.isSome(figure.rider.on) || figure.isNew()) return
		Option.map(this.last(), heart => {
			// Three seconds for this heart, and more for every other.
			const long = 3 + Number.decrement(bandsOf(this.game, heart.giant - 3).length) * 0.8
			const age = this.game.time - heart.at
			if (!Number.between(age, {maximum: long, minimum: 0.15})) return
			// Only near its giant. Whoever is far ahead already rides to the next one.
			if (Math.abs(this.game.giants.next(figure.rider.s).n - heart.giant) > 8) return
			const ahead = this.game.giants.get(heart.giant).s + age * PACE - figure.rider.s
			if (!Number.between(ahead, {maximum: 420, minimum: -100})) return
			const high = 12 + 34 * Math.sin((0.2 + (0.7 * age) / long) * Math.PI)
			const above = this.game.land.base(figure.rider.s) + high - figure.rider.y
			const across = this.lean() * 10 + (figure.place - 1.5) * 2.25 - figure.rider.x
			figure.rider.glide({above, across, ahead, pace: PACE}, dt)
			if (age > 0.6 && Math.abs(ahead) < 6 && Math.abs(above) < 6) figure.strike('hands', this.game.time + 0.1)
		})
	}

	private last() {
		return Array.findLast(this.game.won, won => this.game.land.nth(won.giant) % ROUND === Number.decrement(ROUND))
	}

	// All thumbs together lean the chain.
	private lean() {
		const sum = Array.reduce(this.game.people, 0, (all, place) => {
			const friend = this.game.figure(place).rider
			return friend.hold ? all + friend.aim : all
		})
		return clamp(sum, -1, 1)
	}
}

export const bow: RuleKind = {id: BOW, name: 'Rainbow', rule: game => new Bow(game)}
