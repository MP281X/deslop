// What the hook would take now: the friend, the enemy or the iron ring he looks at, if it can really be thrown there.
import {Array, Number, Option, pipe} from 'effect'

import type {Fighter} from '#rules/fighter.ts'
import type {Land} from '#rules/land.ts'
import {clamp, larger} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, RINGS} from '#rules/wire.ts'

// Radians beside the middle of the picture at most, and for a ring, which nobody should see without its sign.
const WIDE = {one: 0.42, ring: 0.75} as const
// How much nearer to it another one has to be.
const KEEP = 0.05
// Radians his look goes over his head: he stands in the lower half of the picture.
const OVER = 0.14
const SLOTS = Array.range(0, Number.decrement(ACTORS))

export type Sighting = {
	readonly eye: Vec
	readonly pitch: number
	readonly shows: (at: Vec, options: {readonly kept: boolean}) => boolean
	readonly yaw: number
}
export type Aimed = {readonly at: Vec; readonly comes: boolean; readonly who: number}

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
		return this.me.hook.available && this.me.hook.reaches(mark.who)
	}

	private nearest(from: Sighting) {
		const up = from.pitch + OVER
		this.look.put(Math.sin(from.yaw) * Math.cos(up), Math.sin(up), Math.cos(from.yaw) * Math.cos(up))
		const some = Array.flatMap(SLOTS, slot =>
			Option.match(this.other(slot), {
				onNone: () => [],
				onSome: one => (one === this.me || one.ink >= 0.3 ? [] : [this.score(from, slot, one.rig.chest.at)])
			})
		)
		const local = Option.getOrUndefined(this.land.country)?.ringsNear(this.me.place.x, this.me.place.z) ?? []
		const rings = Array.map(this.land.rings, (ring, nth) => this.score(from, RINGS + nth, ring.at))
		return pipe(
			[...some, ...rings, ...Array.map(local, entry => this.score(from, RINGS + entry.nth, entry.ring.at))],
			Array.filter(one => one.off < (one.who < RINGS ? WIDE.one : WIDE.ring)),
			Array.sortWith(one => one.off, Number.Order),
			Array.findFirst(
				one =>
					from.shows(one.at, {kept: one.who === this.was}) &&
					this.me.hook.reaches(one.who) &&
					this.me.hook.passage.clear(from.eye, one.at)
			),
			Option.map(one => ({at: one.at, comes: this.me.hook.comes(one.who), who: one.who}) satisfies Aimed)
		)
	}

	private score(from: Sighting, who: number, at: Vec) {
		const way = this.way.difference(at, from.eye)
		const kept = who === this.was ? KEEP : 0
		return {at, off: Math.acos(clamp(way.dot(this.look) / larger(way.length(), 1e-6), -1, 1)) - kept, who}
	}
}
