// What the hook would take now: the friend, the enemy or the iron ring he looks at, if it can really be thrown there.
import {Array, Number, Option, pipe} from 'effect'

import {feel} from './feel.ts'

import type {Fighter} from '#rules/fighter.ts'
import type {Land} from '#rules/land.ts'
import {clamp, larger} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, RINGS} from '#rules/wire.ts'

const SLOTS = Array.range(0, Number.decrement(ACTORS))

export type Sighting = {
	readonly eye: Vec
	// Whom he fights: if the rope reaches him it takes nothing else.
	readonly lock: number
	readonly pitch: number
	readonly shows: (at: Vec, options: {readonly kept: boolean}) => boolean
	readonly yaw: number
}
export type Aimed = {readonly at: Vec; readonly comes: boolean; readonly eye: boolean; readonly who: number}

export class Aim {
	private readonly other: (slot: number) => Option.Option<Fighter>
	private readonly land: Land
	private readonly look = new Vec()
	readonly me: Fighter
	private readonly way = new Vec()
	private was = -1

	constructor(me: Fighter, land: Land, other: (slot: number) => Option.Option<Fighter>) {
		this.me = me
		this.land = land
		this.other = other
	}

	find(from: Sighting) {
		const found = this.me.hook.available ? this.nearest(from) : Option.none<Aimed>()
		this.was = Option.getOrUndefined(found)?.who ?? -1
		return found
	}

	// A press belongs to the sign he saw, even if the view has turned before the finger lifts.
	takes(mark: Aimed) {
		return this.me.hook.available && this.local(mark) && this.me.hook.reaches(mark.who)
	}

	// Looking at a boss is not an invitation to fly past it to a distant tree.
	// Keep arena holds; beyond them he has to look away to leave the fight.
	private local(mark: {readonly at: Vec; readonly who: number}) {
		if (mark.who < RINGS || !this.me.foe.carved || this.me.foe.dead) return true
		if (this.me.foe.place.distance(mark.at) <= 24) return true
		const toward = this.way.difference(this.me.foe.rig.chest.at, this.me.rig.chest.at)
		return !this.me.locked && this.look.dot(toward) < 0.6 * toward.length()
	}

	private nearest(from: Sighting) {
		const up = from.pitch + feel.hook.over
		this.look.put(Math.sin(from.yaw) * Math.cos(up), Math.sin(up), Math.cos(from.yaw) * Math.cos(up))
		const some = Array.flatMap(SLOTS, slot =>
			Option.match(this.other(slot), {
				onNone: () => [],
				onSome: one =>
					one === this.me || one.ink >= 0.3 ? [] : [this.score(from, slot, one.hook.target, {eye: one.hook.eye})]
			})
		)
		const local = Option.getOrUndefined(this.land.country)?.ringsNear(this.me.place.x, this.me.place.z) ?? []
		const rings = Array.map(this.land.rings, (ring, nth) => this.score(from, RINGS + nth, ring.at))
		return pipe(
			[...some, ...rings, ...Array.map(local, entry => this.score(from, RINGS + entry.nth, entry.ring.at))],
			Array.filter(one => one.off < (one.who < RINGS && !one.eye ? feel.hook.wide.one : feel.hook.wide.ring)),
			// A distant hold seen through the shoulder must not steal its short opening.
			Array.sortWith(one => (one.eye ? -1 : one.off), Number.Order),
			Array.findFirst(
				one =>
					this.local(one) &&
					from.shows(one.at, {kept: one.who === this.was}) &&
					this.me.hook.reaches(one.who) &&
					this.me.hook.passage.clear(from.eye, one.at)
			),
			Option.map(one => ({at: one.at, comes: this.me.hook.comes(one.who), eye: one.eye, who: one.who}) satisfies Aimed)
		)
	}

	private score(from: Sighting, who: number, at: Vec, options: {readonly eye?: boolean} = {}) {
		const way = this.way.difference(at, from.eye)
		const liked = who === this.was ? feel.hook.keep : 0
		const kept = who === from.lock ? Math.PI : liked
		return {
			at,
			eye: options.eye ?? false,
			off: Math.acos(clamp(way.dot(this.look) / larger(way.length(), 1e-6), -1, 1)) - kept,
			who
		}
	}
}
