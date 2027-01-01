// What the hook would take now: the friend, the enemy or the hold he looks at, if it can really be thrown there.
import {Array, Number, Option, pipe} from 'effect'

import {feel} from './feel.ts'

import type {Fighter} from '#rules/fighter.ts'
import {codeOf, holdsNear, isOpen} from '#rules/holds.ts'
import type {Hold} from '#rules/holds.ts'
import type {Land} from '#rules/land.ts'
import {clamp, larger, wrap} from '#rules/math.ts'
import {ROPE} from '#rules/passage.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, LAND} from '#rules/wire.ts'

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

export class Aim {
	private readonly other: (slot: number) => Option.Option<Fighter>
	private readonly land: Land
	private readonly look = new Vec()
	readonly me: Fighter
	private readonly way = new Vec()
	private was = {code: -1, who: -1}
	// What the land offers, looked for anew once he has gone a metre.
	private holds: readonly Hold[] = []
	private readonly looked = new Vec(1e9)
	private readonly feet = new Vec()

	constructor(me: Fighter, land: Land, other: (slot: number) => Option.Option<Fighter>) {
		this.me = me
		this.land = land
		this.other = other
	}

	find(from: Sighting) {
		const found = this.me.hook.available ? this.nearest(from) : Option.none<Aimed>()
		this.was = Option.getOrElse(found, () => ({code: -1, who: -1}))
		return found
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

	private offered() {
		const feet = this.feet.put(this.me.place.x, this.me.place.y + this.me.alt, this.me.place.z)
		if (feet.distance(this.looked) > 1) {
			this.looked.set(feet)
			this.holds = holdsNear(this.land, feet, feel.hook.sees)
		}
		return this.holds
	}

	private isSame(one: {readonly code: number; readonly who: number}) {
		return one.who === this.was.who && one.code === this.was.code
	}

	// How well a hold of the land lies: before him, high, and within reach. Radians off, and what else speaks against it.
	private lies(from: Sighting, hold: Hold) {
		const at: Vec = hold.at
		const shy: typeof feel.hook.shy = feel.hook.shy
		const way = this.way.difference(at, from.eye)
		const aside = Math.abs(wrap(Math.atan2(way.x, way.z) - from.yaw))
		const over = Math.abs(Math.atan2(way.y, Math.hypot(way.x, way.z)) - from.pitch - feel.hook.over * 2)
		const far = this.feet.distance(at)
		const near = far <= ROPE.hold
		const close = Math.hypot(at.x - this.feet.x, at.z - this.feet.z)
		const one = {at, code: codeOf(at), eye: false, hold: Option.some(hold), near, who: LAND}
		const against =
			(near ? 0 : shy.far + (far - ROPE.hold) * shy.metre) +
			clamp(shy.close.within - close, 0, shy.close.within) * shy.close.each +
			clamp(shy.low.under - at.y + this.feet.y, 0, shy.low.under) * shy.low.each +
			(hold.bare ? shy.bare : 0) -
			(this.isSame(one) ? feel.hook.keep : 0)
		return {...one, off: aside + over * shy.over + against}
	}

	private reached(one: {
		readonly at: Vec
		readonly code: number
		readonly hold: Option.Option<Hold>
		readonly near: boolean
		readonly who: number
	}) {
		if (one.who !== LAND) return this.me.hook.reaches(one.who)
		if (one.near) return Option.isSome(this.me.hook.finds(one.code))
		this.me.hook.passage.gather(this.feet, one.at)
		return Option.exists(one.hold, hold => isOpen(this.land, hold)) && this.me.hook.passage.sees(this.feet, one.at)
	}

	private nearest(from: Sighting) {
		const up = from.pitch + feel.hook.over
		this.look.put(Math.sin(from.yaw) * Math.cos(up), Math.sin(up), Math.cos(from.yaw) * Math.cos(up))
		return pipe(
			[
				...Array.flatMap(SLOTS, slot =>
					Option.match(this.other(slot), {
						onNone: () => [],
						onSome: one =>
							one === this.me || one.ink >= 0.3 ? [] : [this.score(from, slot, one.hook.target, {eye: one.hook.eye})]
					})
				),
				...Array.map(this.offered(), hold => this.lies(from, hold))
			],
			Array.filter(one => one.off < (one.who === LAND || one.eye ? feel.hook.wide.hold : feel.hook.wide.one)),
			// A distant hold seen through the shoulder must not steal its short opening.
			Array.sortWith(one => (one.eye ? -1 : one.off), Number.Order),
			Array.findFirst(
				one =>
					this.local(one) &&
					from.shows(one.at, {kept: this.isSame(one)}) &&
					this.reached(one) &&
					this.me.hook.passage.clear(from.eye, one.at)
			),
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
	}

	private score(from: Sighting, who: number, at: Vec, options: {readonly eye: boolean}) {
		const way = this.way.difference(at, from.eye)
		const liked = who === this.was.who ? feel.hook.keep : 0
		const kept = who === from.lock ? Math.PI : liked
		return {
			at,
			code: -1,
			eye: options.eye,
			hold: Option.none<Hold>(),
			near: true,
			off: Math.acos(clamp(way.dot(this.look) / larger(way.length(), 1e-6), -1, 1)) - kept,
			who
		}
	}
}
