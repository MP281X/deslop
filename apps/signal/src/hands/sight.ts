// Large walls obstruct the camera and break the lock.
import {Array, Number, Option, Predicate} from 'effect'

import type {Framing} from './framing.ts'
import type {Room} from './room.ts'
import {Around, Panels, large} from './room.ts'
import type {Framed} from './subject.ts'

import type {Land} from '#rules/land.ts'
import {larger, smaller} from '#rules/math.ts'
import {Cut} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const CUT = new Cut()

export type Torso = {readonly rig: {readonly chest: {readonly at: Vec}; readonly head: {readonly at: Vec}}}

export class Sight {
	private readonly around: Around
	private readonly room: Room
	private readonly view: Framing
	private readonly small = new Panels()
	private readonly last = new WeakMap<Solid, number>()
	private readonly both = Array.empty<Solid>()
	private picture = 0
	private readonly low = new Vec()
	private readonly high = new Vec()
	wall = false

	constructor(land: Land, room: Room, view: Framing) {
		this.around = new Around(land)
		this.room = room
		this.view = view
	}

	between(hero: Torso, foe: Torso) {
		return Array.some(
			this.room.close,
			wall => wall.name !== 'end' && CUT.through(wall, hero.rig.head.at, foe.rig.chest.at)
		)
	}

	walled(foe: Torso, all = this.room.close) {
		const eye: Vec = this.view.eye
		function blocked(point: Vec) {
			return Array.some(all, wall => wall.name !== 'end' && large(wall) && CUT.through(wall, point, eye))
		}
		return blocked(foe.rig.head.at) && blocked(foe.rig.chest.at)
	}

	private obstacles(joints: readonly Vec[]) {
		const low = this.low.set(this.view.eye)
		const high = this.high.set(this.view.eye)
		for (const v of joints) {
			low.put(smaller(low.x, v.x), smaller(low.y, v.y), smaller(low.z, v.z))
			high.put(larger(high.x, v.x), larger(high.y, v.y), larger(high.z, v.z))
		}
		return this.small.within(
			this.room.close,
			wall =>
				wall.x0 <= high.x + 0.13 &&
				wall.x1 >= low.x - 0.13 &&
				wall.y0 <= high.y + 0.13 &&
				wall.y1 >= low.y - 0.13 &&
				wall.z0 <= high.z + 0.13 &&
				wall.z1 >= low.z - 0.13 &&
				wall.name !== 'end' &&
				large(wall)
		)
	}
	// Count joints, not intersections: several boards over the same
	// shoulder are still only one covered point. No padding on these rays.
	covered(hero: Framed, eye: Vec = this.view.eye) {
		const joints = [
			hero.rig.head.at,
			hero.rig.chest.at,
			hero.rig.pelvis.at,
			hero.rig.arms[0].upper.at,
			hero.rig.arms[1].upper.at,
			hero.rig.legs[0].shin.at,
			hero.rig.legs[1].shin.at
		]
		const walls = this.obstacles(joints)
		return Array.countBy(joints, point => Array.some(walls, wall => CUT.through(wall, point, eye))) > 3
	}

	private together(other: readonly Solid[]) {
		this.picture = Number.increment(this.picture)
		const cursor = {n: 0}
		for (const walls of [this.room.close, other]) {
			for (const wall of walls) {
				if (this.last.get(wall) !== this.picture) {
					this.last.set(wall, this.picture)
					this.both[cursor.n] = wall
					cursor.n += 1
				}
			}
		}
		this.both.length = cursor.n
		return this.both
	}

	step(lock: Option.Option<Framed>, dt: number) {
		this.wall = false
		const other = Option.getOrUndefined(lock)
		if (Predicate.isNotUndefined(other)) {
			// Both searches borrow the same panels. Compare their identity, not every plane and vertex.
			const both = this.together(this.around.take(other.place, 4, dt))
			this.wall = this.walled(other, both)
		}
	}
}
