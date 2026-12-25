// A bow in the sky that all of you build: every heart puts a band in it, in the colour of whoever broke it. The fourth giant ends it: break that one too and the bow opens, and all fly through it side by side, the longer the more bands it had. Ride past and it falls apart.
import {Array, Number, Option} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import type {Figure} from '#game/figure.ts'
import type {Game} from '#game/game.ts'
import type {Giant} from '#giants/giant.ts'
import {isTall} from '#giants/tall.ts'
import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'
import type {Won} from '#room/contract.ts'

// The way through the open bow, in metres a second.
const PACE = 60
export const BOW = VariantId.make('bow')

// Which bow stands here, by the number of its first giant.
export function bowAt(game: Game, s: number) {
	const next = game.giants.next(s).n
	return next - (game.land.nth(next) % 4)
}

// Its bands so far, the first one first.
export function bandsOf(game: Game, first: number): readonly Won[] {
	return Array.filter(game.won, won => won.giant >= first && won.giant < first + 4)
}

class Bow extends Rule {
	private flight = Option.none<{readonly began: number; readonly from: number; readonly long: number}>()

	override readonly broke = (giant: Giant) => {
		if (!isTall(this.game.land.nth(giant.n))) return
		// Three seconds for this heart, and more for every other.
		const others = Array.countBy(this.game.won, won => won.giant < giant.n && won.giant > giant.n - 4)
		this.flight = Option.some({began: this.game.time, from: giant.s, long: 3 + others * 0.8})
	}

	// Hand in hand, from left to right by their places, as far apart as two hands reach. Nobody dives now: a held thumb only leans, and with it all of them.
	override readonly pull = (figure: Figure, dt: number) => {
		if (Option.isSome(figure.rider.on)) return
		Option.map(this.flight, flight => {
			const age = this.game.time - flight.began
			const ahead = flight.from + age * PACE - figure.rider.s
			if (!Number.between(age, {maximum: flight.long, minimum: 0.15}) || Math.abs(ahead) > 420) return
			const high = 12 + 34 * Math.sin((0.2 + (0.7 * age) / flight.long) * Math.PI)
			const above = this.game.land.base(figure.rider.s + ahead) + high - figure.rider.y
			const across = this.lean() * 10 + (figure.place - 1.5) * 2.25 - figure.rider.x
			figure.rider.glide({above, across, ahead, pace: PACE}, dt)
			if (age > 0.6 && Math.abs(ahead) < 6 && Math.abs(above) < 6) figure.strike('hands', this.game.time + 0.1)
		})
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
