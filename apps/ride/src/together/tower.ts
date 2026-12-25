// Come down on a friend with the thumb down and you stand on their hands. Let go and you leap, higher with every friend below you.
import {Array, Equal, Number, Option, Order, pipe} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import {hopped, sparked} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
import type {Rider} from '#game/rider.ts'
import {clamp} from '#rig/space.ts'
import {PLACES, VariantId} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'

// Metres from board to board.
const TALL = 3
// Seconds after a throw until a friend draws you on top again.
const REST = 7

const CLOSEST = Order.mapInput(Order.Number, (one: {readonly away: number}) => one.away)

// Near enough above a friend, who was not thrown just now, and not shooting past each other.
function isOver(rider: Rider, friend: Rider) {
	return (
		friend.thrown > 0.8 &&
		friend.vy - rider.vy < 60 &&
		Math.abs(friend.s - rider.s) < 5 &&
		Math.abs(friend.x - rider.x) < 4 &&
		Number.between(rider.y - friend.y, {maximum: 5.5, minimum: 0.3})
	)
}

// Where somebody stands, how far they still are from standing straight, and whether they stood there before.
class Step {
	before = Option.none<Place>()
	private s = 0
	private x = 0
	private y = 0

	begin(rider: Rider, below: Rider, tall: number) {
		this.s = rider.s - below.s
		this.x = rider.x - below.x
		this.y = rider.y - below.y - tall
	}

	keep(rider: Rider) {
		this.before = rider.on
	}

	over(below: Rider, tall: number, dt: number) {
		// On a slow line somebody may be seen far beside the friend they stand on: they glide there, never jump.
		const left = Number.max(Math.exp(-dt * 9), 1 - (50 * dt) / Number.max(0.1, Math.hypot(this.s, this.x, this.y)))
		this.s *= left
		this.x *= left
		this.y *= left
		return {s: below.s + this.s, x: below.x + this.x, y: below.y + tall + this.y}
	}
}

class Tower extends Rule {
	private readonly steps = Array.map(PLACES, () => new Step())
	private held = 0
	private rested = REST
	private think = 0
	private goal = Option.none<Figure>()

	private above(figure: Figure) {
		return Array.findFirst(this.game.figures, other => Option.contains(other.rider.on, figure.place))
	}

	// Two phones may each have put their rider on the other. That is no tower, has no end and counts too many, until one of them gets off.
	private top(figure: Figure, count = 0): Figure {
		return Option.match(count > 3 ? Option.none() : this.above(figure), {
			onNone: () => figure,
			onSome: other => this.top(other, Number.increment(count))
		})
	}

	private below(figure: Figure, count = 0): number {
		return Option.match(figure.rider.on, {
			onNone: () => count,
			onSome: place => (count > 3 ? count : this.below(this.game.figure(place), Number.increment(count)))
		})
	}

	private standsOn(figure: Figure, other: Figure, count = 0): boolean {
		return Option.exists(
			figure.rider.on,
			place =>
				place === other.place || (count < 4 && this.standsOn(this.game.figure(place), other, Number.increment(count)))
		)
	}

	// Two weigh more: down the hill they go faster.
	override readonly pull = (figure: Figure, dt: number) => {
		if (!figure.rider.air && Option.isSome(this.above(figure))) figure.rider.nudge(6 * dt, 0, 0)
	}

	// Who stands on somebody's hands goes where they go, the lowest first.
	override readonly tie = (dt: number) => {
		for (const level of [1, 2, 3]) {
			for (const figure of this.game.figures) if (this.below(figure) === level) this.carry(figure, dt)
		}
		pipe(
			this.game.figures,
			Array.zip(this.steps),
			Array.forEach(pair => {
				this.leap(pair[0], pair[1])
			})
		)
	}

	// Whoever stood there a moment ago and does no more has just left.
	private leap(figure: Figure, step: Step) {
		if (Option.isNone(figure.rider.on)) {
			Option.map(step.before, on => {
				hopped(this.game, figure.rider)
				// A throw at a tall giant has pushed them already.
				if (figure.isThrownBy(on, this.game.giants.next(figure.rider.s).n)) return
				this.game.figure(on).carried(this.game.time)
			})
		}
		step.keep(figure.rider)
	}

	private carry(figure: Figure, dt: number) {
		Option.map(Option.all([figure.rider.on, Array.get(this.steps, figure.place)]), found => {
			const carrier = this.game.figure(found[0])
			// A gift may make them larger.
			const tall = TALL * carrier.body.size
			if (Option.isNone(found[1].before)) sparked(this.game, figure, 8)
			if (!Equal.equals(found[1].before, figure.rider.on)) found[1].begin(figure.rider, carrier.rider, tall)
			figure.rider.board(carrier.rider, found[1].over(carrier.rider, tall, dt))
			figure.strike('stand', this.game.time + 0.1)
			carrier.strike('carry', this.game.time + 0.1)
		})
	}

	override readonly step = (figure: Figure, dt: number) => {
		this.rested += dt
		Option.match(figure.rider.on, {
			onNone: () => {
				if (figure.rider.air && !figure.isNew()) this.fall(figure, dt)
			},
			onSome: on => {
				this.stay(figure, this.game.figure(on), dt)
			}
		})
	}

	private stay(figure: Figure, carrier: Figure, dt: number) {
		const count = this.below(figure)
		if (count > 3) {
			// Each on the other: whoever has the lower place rides on.
			if (figure.place < carrier.place) figure.rider.stand(Option.none())
			else carrier.rider.stand(Option.none())
			return
		}
		// Two on the same hands: one climbs on.
		pipe(
			this.game.figures,
			Array.findFirst(other => other.place < figure.place && Option.contains(other.rider.on, carrier.place)),
			Option.map(twin => {
				figure.rider.stand(Option.some(this.top(twin).place))
			})
		)
		this.held += dt
		if (figure.rider.hold || this.held < 0.4) return
		figure.rider.stand(Option.none())
		if (this.game.throws(figure, carrier)) return
		figure.rider.hurry()
		figure.rider.nudge(count * 3 - 3, 0, 0)
		this.game.pilot.launch(figure.rider, 24 + count * 6)
		figure.somersault()
		this.game.jolt(0.25)
	}

	private fall(figure: Figure, dt: number) {
		const rider = figure.rider
		// A tower calls everybody near it, and needs no rest.
		const tower = Array.findFirst(
			this.game.others(figure),
			other =>
				Option.isSome(other.rider.on) && Option.isNone(this.above(other)) && Math.abs(other.rider.s - rider.s) < 60
		)
		Option.map(tower, top => {
			rider.nudge(clamp(top.rider.s - rider.s, -1, 1) * 14 * dt, clamp((top.rider.x - rider.x) * 2, -9, 9) * dt, 0)
		})
		if (rider.thrown < 0.4) this.rested = 0
		if (rider.vy > 3 || rider.thrown < 0.8) return
		pipe(
			this.game.carriers(figure),
			Array.findFirst(
				other =>
					!other.isNew() &&
					Option.isNone(this.above(other)) &&
					!this.standsOn(other, figure) &&
					isOver(rider, other.rider)
			),
			Option.filter(() => rider.hold),
			Option.match({
				onNone: () => {
					// Another rule may want them down on a friend already.
					if (Option.isSome(this.game.helps(figure))) return
					if (Option.isSome(tower) || this.rested > REST) this.draw(figure, dt)
				},
				onSome: friend => {
					rider.stand(Option.some(friend.place))
					this.held = 0
					this.goal = Option.none()
				}
			})
		)
	}

	// Falling near a friend is enough: you are drawn on top. So a bad landing beside a friend is never a bad landing.
	private draw(figure: Figure, dt: number) {
		this.think -= dt
		if (figure.rider.vy > -2) {
			this.goal = Option.none()
			this.think = 0
		} else if (this.think <= 0) {
			this.think = 0.15
			this.goal = this.nearest(figure)
		}
		Option.map(this.goal, friend => {
			const left = Number.max(0.12, (figure.rider.y - friend.rider.y - 2) / Number.max(6, -figure.rider.vy))
			if (left > 1.1) return
			figure.rider.nudge(
				clamp(((friend.rider.s - figure.rider.s) / left + friend.rider.vs - figure.rider.vs) * 6, -70, 70) * dt,
				clamp(((friend.rider.x - figure.rider.x) / left + friend.rider.vx - figure.rider.vx) * 8, -80, 80) * dt,
				0
			)
		})
	}

	// Whoever will be where you come down, or the top of the tower on them.
	private nearest(figure: Figure) {
		const seconds = this.game.pilot.landing(figure.rider)
		const ghost = this.game.pilot.ghost
		return pipe(
			this.game.carriers(figure),
			Array.filter(friend => Option.isNone(friend.rider.on)),
			Array.map(friend => ({
				across: Math.abs(friend.rider.x - ghost.x),
				away: Math.abs(friend.rider.s + friend.rider.vs * seconds - ghost.s),
				friend,
				wide: Option.isSome(this.above(friend)) ? 2 : 1
			})),
			Array.filter(
				one => one.away < 16 * one.wide && one.across < 6 * one.wide && (one.wide > 1 || !one.friend.rider.air)
			),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(near => this.top(Array.min(near, CLOSEST).friend))
		)
	}
}

export const tower: RuleKind = {id: VariantId.make('tower'), name: 'Tower', rule: game => new Tower(game)}
