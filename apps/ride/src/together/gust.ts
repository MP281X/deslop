// The wind fetches whoever fell behind: it gathers around them and throws them over everybody's heads, or through the heart that stands in between, if that asks for nothing but speed.
import {Array, Number, Option, Schema, pipe} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import {gusted, sparked} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
import type {Giant} from '#giants/giant.ts'
import {GiantNumber, PLACES, VariantId, Word} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'

// Seconds until the wind comes for you again.
const REST = 6
// Seconds in the air on the way over the others.
const FLIGHT = 1.9
// How fast it throws you at a heart.
const THROUGH = 74
// Friends make each other faster, but above this the air holds them back, so nobody rides away.
const CALM = 92

const id = VariantId.make('gust')

class Gust extends Rule {
	private gathered = 0
	private rested = REST
	// By place, the heart somebody is on their way to.
	private readonly goals = Array.map(PLACES, () => Option.none<Giant>())

	// Nothing takes you off your line before you are through.
	override readonly pull = (figure: Figure, dt: number) => {
		const rider = figure.rider
		if (rider.air && rider.vs > CALM && this.game.isPerson(figure.place) && this.game.people.length > 1) {
			rider.nudge((CALM - rider.vs) * 2.2 * dt, 0, 0)
		}
		Option.map(this.goals[figure.place] ?? Option.none(), giant => {
			const left = (giant.s - giant.front - rider.s) / THROUGH
			if (left < 0.05 || !rider.air || rider.hurt < 1) {
				this.goals[figure.place] = Option.none()
				return
			}
			const up = Number.decrement(giant.y + giant.heart - rider.y) / left + (rider.feel.gravity / 2) * left
			rider.nudge(THROUGH - rider.vs, (giant.x - rider.x) / left - rider.vx, up - rider.vy)
		})
	}

	// How far the last one is behind the first. Who just came down ahead of everybody does not count.
	private behind(figure: Figure) {
		const all = pipe(
			this.game.people,
			Array.filter(place => place === figure.place || !this.game.figure(place).isNew()),
			Array.map(place => this.game.figure(place).rider.s)
		)
		return Array.every(all, s => s >= figure.rider.s)
			? Array.reduce(all, figure.rider.s, Number.max) - figure.rider.s
			: 0
	}

	override readonly step = (figure: Figure, dt: number) => {
		this.rested += dt
		// Nor for whoever is on their way up already.
		const isUp = figure.rider.thrown < 1.5 || (figure.rider.air && figure.rider.vy > 8)
		if (this.rested < REST || isUp || Option.isSome(figure.rider.on)) return
		const behind = this.behind(figure)
		const along = Number.min(105, (behind + 9) / FLIGHT + figure.rider.vs * 0.92)
		const giant = this.game.giants.next(figure.rider.s + 6)
		const heart = giant.s - giant.front - figure.rider.s
		const isFree = this.game.giants.isBroken(giant) || (heart > along * FLIGHT && !giant.isLow(figure.rider))
		if (
			!Number.between(behind, {maximum: 300, minimum: 46}) ||
			!(isFree || (!giant.isTall && !giant.isTrial && Number.between(heart, {maximum: 170, minimum: 58})))
		) {
			this.gathered = 0
			return
		}
		this.gathered += dt
		if (this.game.dice.next() < dt * 45) gusted(this.game, figure.rider)
		if (this.gathered < 0.7) return
		this.gathered = 0
		this.rested = 0
		if (isFree) {
			figure.rider.hurry()
			figure.rider.nudge(along - figure.rider.vs, 0, 0)
			this.game.pilot.launch(figure.rider, 30)
		}
		const values = isFree ? [] : [giant.n]
		this.fetch(figure, values)
		this.game.jolt(0.3)
		this.game.tell(figure, Word.make({rule: id, to: figure.place, values}))
	}

	// The thumb has to wait until you are through that heart.
	private fetch(figure: Figure, values: readonly number[]) {
		figure.somersault()
		sparked(this.game, figure, 14)
		for (const n of values) {
			const giant = this.game.giants.get(n)
			const rise = (giant.s - giant.front - figure.rider.s) / THROUGH
			figure.rider.fling({rise, vs: THROUGH, vx: figure.rider.vx, vy: 0})
			this.goals[figure.place] = Option.some(giant)
		}
	}

	override readonly hear = (figure: Figure, from: Place, values: readonly number[]) => {
		if (from === figure.place) this.fetch(figure, Array.filter(values, Schema.is(GiantNumber)))
	}
}

export const gust: RuleKind = {id, name: 'Gust', rule: game => new Gust(game)}
