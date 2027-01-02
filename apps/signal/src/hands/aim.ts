// What the hook would take now. Locked on somebody it is he, if the rope gets to him. Else it is the land: of all that is
// solid before him, what carries him best the way he wants to go.
import {Array, Filter, Number, Option, Order, pipe} from 'effect'

import {feel} from './feel.ts'

import type {Fighter} from '#rules/fighter.ts'
import {biteOn, codeOf, floorBite, isBiteable} from '#rules/holds.ts'
import {BODY_RADIUS} from '#rules/land.ts'
import type {Land} from '#rules/land.ts'
import {clamp, larger, wrap} from '#rules/math.ts'
import {Passage, ROPE, shoulderOf} from '#rules/passage.ts'
import {isLow} from '#rules/rope.ts'
import {Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, LAND} from '#rules/wire.ts'

const SLOTS = Array.range(0, Number.decrement(ACTORS))

export type Sighting = {
	// Whom he is locked on, -1 for nobody.
	readonly lock: number
	// Radians his stick asks him to go, if it asks for anything.
	readonly wish: Option.Option<number>
	readonly yaw: number
}
export type Aimed = {
	readonly at: Vec
	// Of the land: how it is asked for, -1 for somebody.
	readonly code: number
	readonly comes: boolean
	readonly eye: boolean
	// He swings on it, and is not only drawn along.
	readonly lifts: boolean
	readonly who: number
}

type Candidate = {readonly at: Vec; readonly cost: number; readonly lifts: boolean}

const cheapest = Order.mapInput(Number.Order, (one: Candidate) => one.cost)

export class Aim {
	private readonly other: (slot: number) => Option.Option<Fighter>
	readonly me: Fighter
	private readonly land: Land
	private readonly passage: Passage
	private was = Option.none<Aimed>()
	private readonly feet = new Vec()
	private readonly shoulder = new Vec()
	private readonly bite = new Vec()
	private readonly low = new Vec()
	private readonly out = new Vec()
	private readonly side = new Way()
	// The way he wants to go, where he looks, and how long a rope suits his speed.
	private ahead = {x: 0, z: 1}
	private looks = 0
	private long = 0

	constructor(me: Fighter, land: Land, other: (slot: number) => Option.Option<Fighter>) {
		this.me = me
		this.land = land
		this.passage = new Passage(land)
		this.other = other
	}

	find(from: Sighting) {
		this.was = this.me.hook.available
			? Option.orElse(this.locked(from.lock), () => this.nearest(from))
			: Option.none<Aimed>()
		return this.was
	}

	takes(mark: Aimed) {
		if (!this.me.hook.available) return false
		return mark.who === LAND ? Option.isSome(this.me.hook.finds(mark.code)) : this.me.hook.reaches(mark.who)
	}

	private locked(slot: number) {
		return pipe(
			SLOTS,
			Array.findFirst(one => one === slot),
			Option.flatMap(one => this.other(one)),
			Option.filter(one => one !== this.me && this.me.hook.reaches(one.slot)),
			Option.map(
				one =>
					({
						at: one.hook.target,
						code: -1,
						comes: this.me.hook.comes(one.slot),
						eye: one.hook.eye,
						lifts: true,
						who: one.slot
					}) satisfies Aimed
			)
		)
	}

	// Where the stick points, else where he flies, else where he looks.
	private heads(from: Sighting) {
		const v: Vec = this.me.velocity
		const flies = this.me.alt > 0 && Math.hypot(v.x, v.z) > feel.hook.flies
		return Option.getOrElse(from.wish, () => (flies ? Math.atan2(v.x, v.z) : from.yaw))
	}

	private nearest(from: Sighting) {
		const to = this.heads(from)
		this.ahead = {x: Math.sin(to), z: Math.cos(to)}
		this.looks = from.yaw
		const rides: typeof feel.hook.rides = feel.hook.rides
		this.long = clamp(rides.least + this.me.velocity.length() * rides.each, rides.least, rides.most)
		this.feet.put(this.me.place.x, this.me.place.y + this.me.alt, this.me.place.z)
		shoulderOf(this.feet, this.shoulder)
		this.passage.around(this.feet, ROPE.hold + feel.hook.beyond)
		const before = this.freest([
			...pipe(this.faces(), Array.sort(cheapest), Array.take(feel.hook.tries)),
			...this.fronts(feel.hook.feelers.aside),
			...this.floors(feel.hook.floor.aside)
		])
		// Shut in on that side he gets out on another.
		const round = Option.isSome(before.goes)
			? before
			: this.freest([...this.fronts(feel.hook.feelers.round), ...this.floors(feel.hook.feelers.round)])
		return pipe(
			before.goes,
			Option.orElse(() => round.goes),
			Option.orElse(() => before.holds),
			Option.orElse(() => round.holds),
			Option.map(
				one =>
					({at: one.at, code: codeOf(one.at), comes: false, eye: false, lifts: one.lifts, who: LAND}) satisfies Aimed
			)
		)
	}

	// The cheapest the rope gets to that takes him on past it or some way to it, and any it gets to. What has no room under
	// it to swing draws him, and costs as much.
	private freest(ones: readonly Candidate[]) {
		const shut = Array.empty<Candidate>()
		const [high, low] = Array.partition(
			ones,
			Filter.fromPredicate(one => one.lifts)
		)
		const swing = pipe(
			high,
			Array.sort(cheapest),
			Array.take(feel.hook.tries),
			Array.findFirst(one => {
				if (!this.reaches(one)) return false
				const way = {floor: this.me.place.y, ...this.ahead}
				if (this.passage.swings(this.shoulder, one.at, way)) return true
				shut[shut.length] = {at: one.at, cost: this.costs(one.at, {lifts: false}), lifts: false}
				return false
			})
		)
		// What he comes to without going on from there, and what he only holds on to.
		const before = {goes: Option.none<Candidate>(), holds: Option.none<Candidate>()}
		const ways = Array.getSomes([
			pipe(
				[...low, ...shut],
				Array.sort(cheapest),
				Array.findFirst(one => {
					if (!this.reaches(one)) return false
					before.holds = Option.orElse(before.holds, () => Option.some(one))
					if (!this.drawsFree(one.at)) return false
					if (this.goesOn(one.at)) return true
					if (one.at.distance(this.shoulder) > feel.hook.short) {
						before.goes = Option.orElse(before.goes, () => Option.some({...one, cost: one.cost + feel.hook.shy.stops}))
					}
					return false
				})
			),
			swing,
			before.goes
		])
		return {
			goes: Array.isReadonlyArrayNonEmpty(ways) ? Option.some(Array.min(ways, cheapest)) : Option.none<Candidate>(),
			holds: before.holds
		}
	}

	// The wire gets there, and what the rules make of its place is in reach as well.
	private reaches(one: Candidate) {
		return (
			one.cost < Infinity && this.passage.sees(this.feet, one.at) && Option.isSome(this.me.hook.finds(codeOf(one.at)))
		)
	}

	// Drawn to it, he comes past all that lies between.
	private drawsFree(at: Vec) {
		this.low.put(this.feet.x, this.feet.y + 0.7, this.feet.z)
		return this.passage.clear(this.low, this.out.put(at.x, at.y + 0.3, at.z), BODY_RADIUS)
	}

	// Sprung off there he comes on, and not into the sea.
	private goesOn(at: Vec) {
		this.low.put(at.x, at.y + 1.2, at.z)
		const to = this.out.put(this.ahead.x, 0, this.ahead.z).scale(feel.hook.beyond).add(this.low)
		to.y += 1.3
		return this.passage.clear(this.low, to) && Array.every(feel.hook.dry, far => this.isDry(at, far))
	}

	private isDry(at: Vec, far: number) {
		return Option.isSome(floorBite(this.land, at.x + this.ahead.x * far, at.z + this.ahead.z * far, at.y + 2.5))
	}

	private along(at: Vec) {
		return (at.x - this.shoulder.x) * this.ahead.x + (at.z - this.shoulder.z) * this.ahead.z
	}

	// Of each solid the place that is nearest to where a rope would hold best.
	private faces() {
		const middle = this.out
			.put(this.ahead.x, 0, this.ahead.z)
			.scale(ROPE.hold * 0.45)
			.add(this.feet)
		return pipe(
			this.land.near(middle.x, middle.z, ROPE.hold * 0.75),
			Array.filter(solid => isBiteable(solid) && solid.y1 > this.feet.y + feel.hook.over),
			Array.map(solid => this.bestOn(solid)),
			Array.getSomes
		)
	}

	private bestOn(solid: Solid) {
		return Array.reduce(feel.hook.slants, Option.none<Candidate>(), (best, slant) => {
			const far = this.long * slant.ahead
			const to = this.bite.put(
				this.shoulder.x + this.ahead.x * far,
				this.shoulder.y + this.long * slant.up,
				this.shoulder.z + this.ahead.z * far
			)
			const at = biteOn(solid, to, this.low, this.side)
			// On a wall across his way he takes the top of it.
			const across = -(this.side.x * this.ahead.x + this.side.z * this.ahead.z)
			const lifts = this.lifts(at)
			const cost = this.costs(at, {lifts}) + larger(0, across - 0.3) * feel.hook.shy.across
			return cost < Option.match(best, {onNone: () => feel.hook.shy.most, onSome: one => one.cost})
				? Option.some({at: new Vec().set(at), cost, lifts})
				: best
		})
	}

	// What stands right before him hides the best place on what lies behind it, and is a hold itself.
	private fronts(aside: readonly number[]) {
		return pipe(
			aside,
			Array.flatMap(turn => Array.map(feel.hook.feelers.up, up => ({turn, up}))),
			Array.map(one => {
				const flat = Math.cos(one.up) * ROPE.hold
				const s = Math.sin(one.turn) * flat
				const c = Math.cos(one.turn) * flat
				const to = this.bite.put(
					this.shoulder.x + this.ahead.x * c + this.ahead.z * s,
					this.shoulder.y + Math.sin(one.up) * ROPE.hold,
					this.shoulder.z + this.ahead.z * c - this.ahead.x * s
				)
				return this.passage.meets(this.shoulder, to)
			}),
			Array.getSomes,
			Array.map(at => this.weighs(at, 0))
		)
	}

	// The floor before him, be it a roof, a slope or a field.
	private floors(aside: readonly number[]) {
		return pipe(
			aside,
			Array.flatMap(turn => Array.map(feel.hook.floor.ahead, far => ({far, turn}))),
			Array.map(one => {
				const s = Math.sin(one.turn) * one.far
				const c = Math.cos(one.turn) * one.far
				const x = Number.round((this.feet.x + this.ahead.x * c + this.ahead.z * s) * 4, 0) / 4
				const z = Number.round((this.feet.z + this.ahead.z * c - this.ahead.x * s) * 4, 0) / 4
				return floorBite(this.land, x, z, this.feet.y + ROPE.hold)
			}),
			Array.getSomes,
			Array.map(at => this.weighs(at, feel.hook.shy.floor))
		)
	}

	private weighs(at: Vec, more: number) {
		const lifts = this.lifts(at)
		return {at, cost: this.costs(at, {lifts}) + more, lifts} satisfies Candidate
	}

	// High enough over the ground to swing under.
	private lifts(at: Vec) {
		return at.y > this.feet.y + 2.5 && !isLow(this.land, this.me, at)
	}

	// What speaks against it, as if in radians.
	private costs(at: Vec, how: {readonly lifts: boolean}) {
		const shy: typeof feel.hook.shy = feel.hook.shy
		const x = at.x - this.shoulder.x
		const z = at.z - this.shoulder.z
		const up = at.y - this.shoulder.y
		const ahead = this.along(at)
		const aside = Math.abs(x * this.ahead.z - z * this.ahead.x)
		const flat = Math.hypot(x, z)
		const far = Math.hypot(flat, up)
		// Never back the way he comes from.
		if (ahead < 0.1 || !Number.between(far, {maximum: ROPE.hold, minimum: feel.hook.least})) return Infinity
		const view = larger(0, Math.abs(wrap(Math.atan2(x, z) - this.looks)) - shy.view.from) * shy.view.each
		const kept = Option.exists(this.was, was => was.who === LAND && was.at.distance(at) < 1.5) ? feel.hook.keep : 0
		const turn = Math.atan2(aside, ahead)
		const off = turn * shy.aside + larger(0, turn - shy.wide.from) * shy.wide.each + view - kept
		// A floor right before him would draw him nowhere, unless it is a step up.
		if (!how.lifts && at.y < this.feet.y + feel.hook.step && flat < feel.hook.short) return Infinity
		if (!how.lifts) return off + shy.low + Math.abs(flat - feel.hook.drawn) * shy.metre
		const room = at.y - this.me.place.y - 1.9
		return (
			off +
			Math.abs(Math.atan2(flat, up) - feel.hook.slant) * shy.slant +
			Math.abs(Math.log(far / this.long)) * shy.long +
			larger(0, shy.short.under - ahead) * shy.short.each +
			larger(0, shy.room.under - room) * shy.room.each
		)
	}
}
