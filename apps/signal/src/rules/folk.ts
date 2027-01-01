// Who lives in the country as one sees them from afar. Nobody fights them, so no server and no other phone has to know of
// them: each has them where the clock puts them, and lets them go the moment the real ones stand there.
import {Array, Function, MutableHashMap, Number, Option, Order, Predicate, pipe} from 'effect'

import {leaderOf} from './encounter.ts'
import type {Encounter} from './encounter.ts'
import {exactHypot} from './exact.ts'
import {homesOf} from './homes.ts'
import {numberOfEnemy} from './kinds.ts'
import type {Land} from './land.ts'
import {Many} from './many.ts'
import {f64, forRange, larger, smaller} from './math.ts'
import {ACTORS, FRIENDS, HZ} from './wire.ts'

// Metres at which one would have to defend himself: whoever is still only a picture there dissolves.
const TOUCH = 11
const POSTS: readonly number[] = Array.range(FRIENDS, Number.decrement(ACTORS))

export type View = {
	// The enemies the fight itself has.
	readonly awake: readonly {readonly dead: boolean; readonly key: number}[]
	// Nobody guards a shrine that is cleared.
	readonly cleared: (key: number) => boolean
	readonly tick: number
	readonly x: number
	readonly z: number
}
// One of a company, who is not there yet.
type Home = {readonly fight: Encounter; readonly nth: number}

// Whether the fight has them, or they are nobody's any more.
function isGone(key: number, view: View) {
	return view.cleared(key) || Array.some(view.awake, one => one.key === key)
}

export class Folk {
	private readonly land: Land
	private readonly many: Many
	// Until which step the ground of a fallen company stays empty.
	private readonly empty = MutableHashMap.empty<number, number>()
	private readonly fades = new Float64Array(ACTORS)
	private round = 0
	private previous = 0
	private budget = 4

	constructor(land: Land) {
		this.land = land
		this.many = new Many({land, seed: 1655})
	}

	private get here() {
		return Array.filter(POSTS, slot => this.many.on[slot] === 1)
	}

	get bodies() {
		return Array.flatMap(this.here, slot =>
			Array.map(Option.toArray(this.many.fighter(slot)), body => ({body, ink: f64(this.fades, slot), slot}))
		)
	}

	step(view: View) {
		for (const one of view.awake) {
			if (one.dead) MutableHashMap.set(this.empty, one.key, view.tick + this.away(one.key))
		}
		const late = view.tick - this.many.tick
		if (Math.abs(late) > HZ) this.many.chronicle.tick = view.tick
		// Only these distant bodies can trail the fight. Pay back a gap over
		// several pictures, still stepping at 120 Hz, rather than all in one.
		else forRange(0, smaller(late, this.budget), () => this.many.step())
		// At a steady rate below 30 pictures/s keep up, with one step to spare.
		this.budget = smaller(8, larger(4, Number.increment(view.tick - this.previous)))
		this.previous = view.tick
		for (const slot of this.here) if (this.isOver(slot, view)) this.many.leave(slot)
		this.round = Number.increment(this.round) % 12
		if (this.round === 0) {
			this.forget(view.tick)
			this.settle(view)
		}
	}

	// Ground where somebody may stand again.
	private forget(tick: number) {
		for (const one of Array.fromIterable(this.empty)) if (one[1] <= tick) MutableHashMap.remove(this.empty, one[0])
	}

	// Steps until somebody may stand again where they fell.
	private away(key: number) {
		const fight = Option.getOrUndefined(this.land.country)?.fight(key)
		return larger(20, Predicate.isUndefined(fight) ? 0 : leaderOf(fight).away) * HZ
	}

	private far(slot: number, view: View) {
		return Option.match(this.many.fighter(slot), {
			onNone: Function.constant(Infinity),
			onSome: body => exactHypot(body.place.x - view.x, body.place.z - view.z)
		})
	}

	private isOver(slot: number, view: View) {
		const far = this.far(slot, view)
		// Once begun, it goes on.
		if (far < TOUCH || f64(this.fades, slot) > 0) this.fades[slot] = smaller(1, f64(this.fades, slot) + 0.03)
		return far > 138 || this.fades[slot] === 1 || isGone(f64(this.many.grounds, slot), view)
	}

	// One more of those who should be in sight and are not, the nearest first.
	private settle(view: View) {
		const here = this.here
		const country = Option.getOrUndefined(this.land.country)
		if (Predicate.isUndefined(country)) return
		pipe(
			// Within which they can be made out.
			country.inhabited(view.x, view.z, 128),
			Array.filter(
				fight =>
					!MutableHashMap.has(this.empty, fight.key) &&
					exactHypot(fight.at.x - view.x, fight.at.z - view.z) >= TOUCH &&
					!isGone(fight.key, view)
			),
			Array.flatMap(fight =>
				Array.map(Array.range(0, Number.decrement(fight.population.length)), nth => ({fight, nth}) satisfies Home)
			),
			Array.filter(
				home =>
					!Array.some(here, slot => this.many.grounds[slot] === home.fight.key && this.many.ranks[slot] === home.nth)
			),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(
				Array.min(
					Order.mapInput(Number.Order, (home: Home) => exactHypot(home.fight.at.x - view.x, home.fight.at.z - view.z))
				)
			),
			Option.map(home => {
				// More would cost a phone too much, and nobody counts them from afar: the last one makes room for a nearer one.
				if (here.length < 12) this.enter(home)
				else this.yields(here, view, exactHypot(home.fight.at.x - view.x, home.fight.at.z - view.z))
			})
		)
	}

	private yields(here: readonly number[], view: View, nearer: number) {
		const last = Array.reduce(here, {far: 0, slot: 0}, (most, slot) => {
			const far = this.far(slot, view)
			return far > most.far ? {far, slot} : most
		})
		if (last.far > nearer + 25) this.fades[last.slot] = larger(0.03, f64(this.fades, last.slot))
	}

	private enter(home: Home) {
		Option.map(
			Option.all({
				at: Array.get(homesOf(this.land, home.fight, this.many.tick / HZ), home.nth),
				slot: Array.findFirst(POSTS, slot => this.many.on[slot] !== 1)
			}),
			one => {
				this.fades[one.slot] = 0
				this.many.join(one.slot, one.at, {
					ground: home.fight.key,
					kind: numberOfEnemy(home.fight.population[home.nth] ?? home.fight.population[0]),
					nth: home.nth
				})
			}
		)
	}
}
