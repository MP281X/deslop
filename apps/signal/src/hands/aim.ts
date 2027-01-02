// What the hook would take now: the friend, the enemy or the hold he looks at, if it can really be thrown there.
import {Array, MutableHashSet, Number, Option, pipe} from 'effect'

import {feel} from './feel.ts'

import type {Fighter} from '#rules/fighter.ts'
import {Offers} from '#rules/holds.ts'
import type {Hold, Offer} from '#rules/holds.ts'
import type {Land} from '#rules/land.ts'
import {clamp, larger, wrap} from '#rules/math.ts'
import {Passage, ROPE, shoulderOf} from '#rules/passage.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, LAND} from '#rules/wire.ts'

// What is done for one picture: things new to him that are looked at, and ropes that are tried. In a town hundreds of
// holds are hidden, and the rest of them waits for the next picture.
const ONCE = {looks: 40, tries: 40}
// Metres round him in which something may hide a hold.
const AROUND = 32
const SLOTS = Array.range(0, Number.decrement(ACTORS))

export type Sighting = {
	readonly eye: Vec
	// Whom he fights: if the rope reaches him it takes nothing else.
	readonly lock: number
	readonly pitch: number
	readonly shows: (at: Vec, options: {readonly kept: boolean}) => boolean
	readonly yaw: number
}
export type Aimed = {
	readonly at: Vec
	// Of a hold of the land: how it is asked for, -1 for somebody.
	readonly code: number
	readonly comes: boolean
	readonly eye: boolean
	// He swings on it, and is not only dragged over the ground.
	readonly lifts: boolean
	// The rope gets there from here.
	readonly near: boolean
	readonly who: number
}

type Candidate = {
	readonly at: Vec
	readonly code: number
	readonly near: boolean
	readonly offer: Option.Option<Offer>
	readonly who: number
}

export class Aim {
	private readonly other: (slot: number) => Option.Option<Fighter>
	private readonly look = new Vec()
	readonly me: Fighter
	private readonly way = new Vec()
	private was = Option.none<Aimed>()
	// What the land offers, looked for anew once he has gone a metre.
	private readonly offers: Offers
	private readonly passage: Passage
	private readonly shoulder = new Vec()
	private readonly looked = new Vec(1e9)
	private looking = false
	private moved = -1
	// Those already found hidden, while the trying goes on over some pictures.
	private readonly hidden = MutableHashSet.empty<number>()
	private tries = 0
	private readonly feet = new Vec()

	constructor(me: Fighter, land: Land, other: (slot: number) => Option.Option<Fighter>) {
		this.me = me
		this.offers = new Offers(land)
		this.passage = new Passage(land)
		this.other = other
	}

	find(from: Sighting) {
		if (this.me.hook.available) {
			this.was = this.looks() ? this.still(from) : this.nearest(from)
		} else {
			this.was = Option.none()
			MutableHashSet.clear(this.hidden)
		}
		return this.was
	}

	// A press belongs to the sign he saw, even if the view has turned before the finger lifts.
	takes(mark: Aimed) {
		if (!this.me.hook.available || !this.local(mark)) return false
		return mark.who === LAND ? Option.isSome(this.me.hook.finds(mark.code)) : this.me.hook.reaches(mark.who)
	}

	// Looking at a boss is not an invitation to fly past it to a distant tree.
	// Keep arena holds; beyond them he has to look away to leave the fight.
	private local(mark: {readonly at: Vec; readonly who: number}) {
		if (mark.who !== LAND || !this.me.foe.carved || this.me.foe.dead) return true
		if (this.me.foe.place.distance(mark.at) <= 24) return true
		const toward = this.way.difference(this.me.foe.rig.chest.at, this.me.rig.chest.at)
		return !this.me.locked && this.look.dot(toward) < 0.6 * toward.length()
	}

	// Looks round anew. That is all that is done for this picture, and never for two in a row.
	private looks() {
		const feet = this.feet.put(this.me.place.x, this.me.place.y + this.me.alt, this.me.place.z)
		const carriage = Option.getOrUndefined(this.me.land.fort)?.carriage
		const motion = carriage?.nearby(feet.x, feet.z, feel.hook.sees) === true ? Math.floor(carriage.time / 10) : -1
		this.looking = !this.looking && (feet.distance(this.looked) > 1 || this.offers.lacks || motion !== this.moved)
		if (!this.looking) return false
		this.moved = motion
		this.looked.set(feet)
		this.offers.look(feet, {most: ONCE.looks, reach: feel.hook.sees})
		this.passage.around(feet, AROUND)
		return true
	}

	// The one he had, as long as it can be seen.
	private still(from: Sighting) {
		return Option.filter(
			this.was,
			was =>
				!MutableHashSet.has(this.hidden, was.code) &&
				from.shows(was.at, {kept: true}) &&
				this.passage.clear(from.eye, was.at)
		)
	}

	private isSame(one: {readonly code: number; readonly who: number}) {
		return Option.exists(this.was, was => one.who === was.who && one.code === was.code)
	}

	// How well a hold of the land lies: before him, high, and within reach. Radians off, and what else speaks against it.
	private lies(from: Sighting, offer: Offer) {
		const hold: Hold = offer.hold
		const at: Vec = hold.at
		const shy: typeof feel.hook.shy = feel.hook.shy
		const way = this.way.difference(at, from.eye)
		const aside = Math.abs(wrap(Math.atan2(way.x, way.z) - from.yaw))
		const over = Math.abs(Math.atan2(way.y, Math.hypot(way.x, way.z)) - from.pitch - feel.hook.over * 2)
		const far = this.feet.distance(at)
		const near = far <= ROPE.hold
		const close = Math.hypot(at.x - this.feet.x, at.z - this.feet.z)
		const one = {at, code: offer.code, eye: false, near, offer: Option.some(offer), who: LAND}
		const against =
			(near ? 0 : shy.far + (far - ROPE.hold) * shy.metre) +
			clamp(shy.close.within - close, 0, shy.close.within) * shy.close.each +
			clamp(shy.low.under - at.y + this.feet.y, 0, shy.low.under) * shy.low.each +
			(hold.bare ? shy.bare : 0) -
			(this.isSame(one) ? feel.hook.keep : 0)
		return {...one, off: aside + over * shy.over + against}
	}

	private reached(one: Candidate) {
		if (one.who !== LAND) return this.me.hook.reaches(one.who)
		if (!one.near) {
			return this.passage.sees(this.feet, one.at) && Option.exists(one.offer, offer => offer.isOpen)
		}
		return pipe(
			one.offer,
			Option.flatMap(offer => offer.answer),
			Option.exists(
				hold =>
					shoulderOf(this.feet, this.shoulder).distance(hold.at) <= ROPE.hold + ROPE.slack &&
					this.passage.sees(this.feet, hold.at)
			)
		)
	}

	private nearest(from: Sighting) {
		const up = from.pitch + feel.hook.over
		this.look.put(Math.sin(from.yaw) * Math.cos(up), Math.sin(up), Math.cos(from.yaw) * Math.cos(up))
		this.tries = ONCE.tries
		const found = pipe(
			[
				...Array.flatMap(SLOTS, slot =>
					Option.match(this.other(slot), {
						onNone: () => [],
						onSome: one =>
							one === this.me || one.ink >= 0.3 ? [] : [this.score(from, slot, one.hook.target, {eye: one.hook.eye})]
					})
				),
				...Array.map(this.offers.all, offer => this.lies(from, offer))
			],
			Array.filter(one => one.off < (one.who === LAND || one.eye ? feel.hook.wide.hold : feel.hook.wide.one)),
			// A distant hold seen through the shoulder must not steal its short opening.
			Array.sortWith(one => (one.eye ? -1 : one.off), Number.Order),
			Array.findFirst(one => this.local(one) && from.shows(one.at, {kept: this.isSame(one)}) && this.isFree(from, one)),
			Option.map(one => ({
				at: one.at,
				code: one.code,
				comes: this.me.hook.comes(one.who),
				eye: one.eye,
				lifts: one.who !== LAND || one.at.y > this.feet.y + feel.hook.lifts,
				near: one.near,
				who: one.who
			}))
		)
		if (Option.isNone(found) && this.tries < 0) return this.still(from)
		MutableHashSet.clear(this.hidden)
		return found
	}

	// He sees it and the rope gets there.
	private isFree(from: Sighting, one: Candidate) {
		const isLand = one.who === LAND
		if (isLand && MutableHashSet.has(this.hidden, one.code)) return false
		this.tries -= 1
		if (this.tries < 0) return false
		const isFree = this.passage.clear(from.eye, one.at) && this.reached(one)
		if (isLand && !isFree) MutableHashSet.add(this.hidden, one.code)
		return isFree
	}

	private score(from: Sighting, who: number, at: Vec, options: {readonly eye: boolean}) {
		const way = this.way.difference(at, from.eye)
		const liked = Option.exists(this.was, was => was.who === who) ? feel.hook.keep : 0
		const kept = who === from.lock ? Math.PI : liked
		return {
			at,
			code: -1,
			eye: options.eye,
			near: true,
			off: Math.acos(clamp(way.dot(this.look) / larger(way.length(), 1e-6), -1, 1)) - kept,
			offer: Option.none<Offer>(),
			who
		}
	}
}
