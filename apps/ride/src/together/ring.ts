// Where somebody broke the heart a burning ring hangs for a moment. Fly through it too: each of you makes it larger and is thrown on.
import {Array, HashSet, Number, Option, pipe} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import {hooped, sparked} from '#game/effects.ts'
import type {Figure} from '#game/figure.ts'
import type {Rider} from '#game/rider.ts'
import type {Giant} from '#giants/giant.ts'
import {clamp} from '#rig/space.ts'
import {VariantId, Word} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'

// Seconds it hangs there after the last one flew through.
const OPEN = 2

const id = VariantId.make('ring')

class Hoop {
	readonly n: number
	readonly s: number
	readonly x: number
	readonly y: number
	since = 0
	who = HashSet.empty<Place>()

	constructor(giant: Giant) {
		this.n = giant.n
		this.s = giant.s - giant.front
		this.x = giant.x + giant.aside
		this.y = giant.y + giant.heart
	}

	away(rider: Rider) {
		return Math.hypot(this.s - rider.s, this.x - rider.x, Number.decrement(this.y - rider.y))
	}

	take(place: Place, now: number) {
		this.since = now
		this.who = HashSet.add(this.who, place)
	}
}

class Ring extends Rule {
	private hoops: readonly Hoop[] = []

	private isFull(hoop: Hoop) {
		return HashSet.size(hoop.who) >= this.game.people.length
	}

	private passes(hoop: Hoop, figure: Figure) {
		hoop.take(figure.place, this.game.time)
		hooped(this.game, [hoop.s, hoop.x, hoop.y], figure, {away: 4 + HashSet.size(hoop.who) * 0.6, life: OPEN})
		sparked(this.game, figure, 22)
		if (this.isFull(hoop)) for (const place of this.game.people) this.game.figure(place).celebrate(this.game.time, 0)
	}

	// Alone there is nobody to leave it for.
	override readonly broke = (giant: Giant, by: Figure) => {
		if (this.game.people.length < 2) return
		const hoop = new Hoop(giant)
		this.hoops = [...Array.takeRight(this.hoops, 2), hoop]
		this.passes(hoop, by)
		// Who broke it at the same moment has a ring of their own, without you.
		this.say(hoop, by)
	}

	private say(hoop: Hoop, by: Figure) {
		this.game.tell(by, Word.make({rule: id, to: by.place, values: [hoop.n]}))
	}

	override readonly hear = (figure: Figure, from: Place, values: readonly number[]) => {
		if (from !== figure.place) return
		pipe(
			this.hoops,
			Array.findFirst(hoop => hoop.n === values[0] && !HashSet.has(hoop.who, figure.place)),
			Option.map(hoop => {
				this.passes(hoop, figure)
			})
		)
	}

	override readonly pull = (figure: Figure, dt: number) => {
		if (!figure.rider.air || figure.rider.hold || !this.game.isPerson(figure.place)) return
		for (const hoop of this.hoops) if (this.game.time - hoop.since < OPEN) this.draw(hoop, figure, dt)
	}

	private draw(hoop: Hoop, figure: Figure, dt: number) {
		if (HashSet.has(hoop.who, figure.place)) {
			// All of you went through: for a moment nobody weighs much, and you see each other fly.
			if (this.isFull(hoop)) figure.rider.nudge(0, 0, 3.5 * this.game.people.length * dt)
			return
		}
		const ahead = hoop.s - figure.rider.s
		const above = Number.decrement(hoop.y - figure.rider.y)
		if (ahead <= 0 || ahead > 75 || Math.abs(above) > 30) return
		const left = Number.max(0.1, ahead / Number.max(figure.rider.vs, 20))
		figure.rider.nudge(
			0,
			clamp(((hoop.x - figure.rider.x) / left - figure.rider.vx) * 4, -40, 40) * dt,
			clamp((above / left + 16 * left - figure.rider.vy) * 7, -70, 95) * dt
		)
	}

	override readonly step = (figure: Figure) => {
		if (!figure.rider.air || Option.isSome(figure.rider.on)) return
		for (const hoop of this.hoops) {
			if (this.game.time - hoop.since < OPEN && !HashSet.has(hoop.who, figure.place) && hoop.away(figure.rider) < 8.5) {
				figure.rider.through(this.game.land.stand(hoop.n).size)
				this.passes(hoop, figure)
				this.game.jolt(0.6)
				this.say(hoop, figure)
			}
		}
	}
}

export const ring: RuleKind = {id, name: 'Ring', rule: game => new Ring(game)}
