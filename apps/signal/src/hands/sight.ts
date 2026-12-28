// What stands between him and the lens. Walls break the lock, thin things open
// after three joints disappear, or as soon as a pole crowds the lens.
import {Array, Number, Option, Order, Predicate, Struct, pipe} from 'effect'

import {Panel} from './city-view.ts'
import type {Scenery} from './city-view.ts'
import type {Framing} from './framing.ts'
import {Around, Panels, apart, cuts, large, sheet, slim} from './room.ts'
import type {Room} from './room.ts'
import type {Framed} from './subject.ts'

import type {Opening} from '#render/engine.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const PASSES = 0.06
const HOLES = 4
export type Torso = {readonly rig: {readonly chest: {readonly at: Vec}; readonly head: {readonly at: Vec}}}

function opens(wall: Solid) {
	return wall.name !== 'leaves' && wall.name !== 'grove' && !large(wall)
}

class Veil {
	readonly wall: Solid
	hits = 0
	post = 0
	who = 1
	time = 0
	stay = 0
	rank = 0
	open = false
	urgent = false

	constructor(wall: Solid) {
		this.wall = wall
	}

	start() {
		this.hits = 0
		this.post = 0
		this.who = 1
	}

	weigh(dt: number, hidden: number) {
		this.time = this.post > 0 ? this.time + dt : 0
		const crosses = this.post > 1 || (this.post > 0 && (this.time > PASSES || this.stay > 0))
		this.urgent = this.hits > 0 || this.post > 1
		this.stay = this.urgent || crosses || (this.hits > 0 && hidden > PASSES) ? 1 : this.stay - dt
		const priority = (this.who === 1 ? 200 : 400) + (this.hits >= 15 ? 180 : 0)
		this.rank = (this.stay < 1 ? 0 : priority) + (this.post > 0 ? 100 : 0) + (this.open ? 50 : 0) + this.hits
	}
	show(index: number) {
		this.open = index < HOLES
		return this
	}
}

class Hole {
	wall = Option.none<Solid>()
	age = 2
	private amount = 0
	get empty() {
		return this.amount < 0.01
	}
	take(veil: Veil) {
		// A newly chosen awning must not inherit the previous post's fully open state.
		if (!Option.contains(this.wall, veil.wall)) this.amount = 0
		this.wall = Option.some(veil.wall)
		this.age = 0
	}
	step(dt: number, rate: number) {
		this.amount += ((this.age < 0.05 ? 1 : 0) - this.amount) * (1 - Math.exp(-dt * rate))
		if (this.empty) this.amount = 0
	}
	opening(wall: Solid) {
		const upright = wall.radius > 0 || wall.axes[1].y === 1
		const angle = upright && wall.radius === 0 ? Math.atan2(wall.axes[0].z, wall.axes[0].x) : 0
		return [
			upright ? wall.centre.x : (wall.x0 + wall.x1) / 2,
			upright ? wall.centre.z : (wall.z0 + wall.z1) / 2,
			upright ? wall.half.x : (wall.x1 - wall.x0) / 2,
			upright ? wall.half.z : (wall.z1 - wall.z0) / 2,
			angle,
			wall.y0,
			smaller(wall.y1 + 0.3, wall.y0 + 11.9),
			this.amount > 0.98 ? 1 : this.amount
		] as const satisfies Opening
	}
}

function pole(wall: Solid, body: Framed, view: Framing, who: number) {
	const eye: Vec = view.eye
	const x = body.rig.chest.at.x - eye.x
	const z = body.rig.chest.at.z - eye.z
	const length = Math.hypot(x, z)
	const fx = view.at.x - eye.x
	const fz = view.at.z - eye.z
	const flat = Math.hypot(fx, fz)
	if (length < 0.5 || flat < 0.01) return 0
	const dx = wall.centre.x - eye.x
	const dz = wall.centre.z - eye.z
	const r = wall.radius > 0 ? wall.radius : larger(wall.x1 - wall.x0, wall.z1 - wall.z0) / 2
	if (who === 0) {
		const dy = view.at.y - eye.y
		const slope = Math.atan2(dy, flat)
		const low = Math.tan(larger(-1.5, slope - view.fov / 2))
		const top = Math.tan(smaller(1.5, slope + view.fov / 2))
		const d = (dx * fx + dz * fz) / flat
		const y = clamp(eye.y + d * low, wall.y0, wall.y1) - eye.y
		const deep = (d * flat + y * dy) / Math.hypot(flat, dy)
		if (
			d > -r &&
			d < 2.2 &&
			Math.abs(dx * fz - dz * fx) / flat < larger(deep, 0.3) * Math.tan(view.fov / 2) * view.aspect + r &&
			wall.y1 > eye.y + d * low &&
			wall.y0 < eye.y + d * top
		) {
			return 2
		}
	}
	const k = (dx * x + dz * z) / length / length
	return k > 0 &&
		k < 0.95 &&
		Math.abs(dx * z - dz * x) / length < 0.3 * k + r &&
		wall.y1 > eye.y + (body.rig.pelvis.at.y - 0.5 - eye.y) * k &&
		wall.y0 < eye.y + (body.rig.head.at.y + 0.1 - eye.y) * k
		? 1
		: 0
}

export class Sight {
	private readonly around: Around
	private readonly room: Room
	private readonly view: Framing
	private readonly seen = new WeakMap<Solid, Veil>()
	private readonly holes = Array.makeBy(HOLES, () => new Hole())
	private list = Array.empty<Veil>()
	private readonly small = new Panels()
	private readonly last = new WeakMap<Solid, number>()
	private readonly both = Array.empty<Solid>()
	private picture = 0
	private readonly low = new Vec()
	private readonly high = new Vec()
	private shut = 0
	private veil = 0
	private opens: readonly Veil[] = []
	wall = false

	constructor(land: Scenery, room: Room, view: Framing) {
		this.around = new Around(land)
		this.room = room
		this.view = view
	}

	between(hero: Torso, foe: Torso) {
		return Array.some(this.room.close, wall => wall.name !== 'end' && cuts(wall, hero.rig.head.at, foe.rig.chest.at))
	}

	walled(foe: Torso, all = this.room.close) {
		const eye: Vec = this.view.eye
		function blocked(point: Vec) {
			return Array.some(all, wall => wall.name !== 'end' && large(wall) && cuts(wall, point, eye))
		}
		return blocked(foe.rig.head.at) && blocked(foe.rig.chest.at)
	}

	private obstacles(joints: readonly Vec[], walls: readonly Solid[], accepts: (wall: Solid) => boolean) {
		const low = this.low.set(this.view.eye)
		const high = this.high.set(this.view.eye)
		for (const v of joints) {
			low.put(smaller(low.x, v.x), smaller(low.y, v.y), smaller(low.z, v.z))
			high.put(larger(high.x, v.x), larger(high.y, v.y), larger(high.z, v.z))
		}
		return this.small.within(
			walls,
			wall =>
				wall.x0 <= high.x + 0.13 &&
				wall.x1 >= low.x - 0.13 &&
				wall.y0 <= high.y + 0.13 &&
				wall.y1 >= low.y - 0.13 &&
				wall.z0 <= high.z + 0.13 &&
				wall.z1 >= low.z - 0.13 &&
				accepts(wall)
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
		const walls = this.obstacles(joints, this.room.close, wall => wall.name !== 'end' && large(wall))
		return Array.countBy(joints, point => Array.some(walls, wall => cuts(wall, point, eye))) > 3
	}

	private told(piece: Solid, who: number) {
		const wall = piece instanceof Panel ? piece.group : piece
		const held = this.seen.get(wall)
		if (Predicate.isNotUndefined(held)) {
			held.who = smaller(held.who, who)
			return held
		}
		const veil = new Veil(wall)
		veil.who = who
		this.seen.set(wall, veil)
		this.list[this.list.length] = veil
		return veil
	}

	private count(body: Framed, walls: readonly Solid[], who: number) {
		const [left, right] = body.rig.arms
		const joints = [
			body.rig.head.at,
			body.rig.chest.at,
			body.rig.pelvis.at,
			body.rig.legs[0].shin.at,
			body.rig.legs[1].shin.at,
			left.upper.at,
			right.upper.at,
			left.fore.at,
			right.fore.at,
			left.hand.at,
			right.hand.at
		]
		const small = this.obstacles(joints, walls, opens)
		if (Array.isArrayEmpty(small)) return 0
		const seen = {n: 0}
		Array.forEach(joints, (point, index) => {
			const hit = {any: false}
			for (const wall of small) {
				if (cuts(wall, point, this.view.eye, index < 5 ? 0.12 : 0)) {
					this.told(wall, who).hits += index < 3 ? 15 : 1
					hit.any = true
				}
			}
			if (hit.any) seen.n += 1
		})
		return seen.n
	}

	private poles(body: Framed, who: number) {
		for (const wall of this.room.close) {
			if (
				who === 0 &&
				opens(wall) &&
				(sheet(wall) || wall.beside(this.view.eye.x, this.view.eye.z, 1.3)) &&
				apart(wall, this.view.eye) < 1.15
			) {
				this.told(wall, who).post = 2
			} else if (opens(wall) && slim(wall)) {
				const on = pole(wall, body, this.view, who)
				if (on > 0) {
					const veil = this.told(wall, who)
					veil.post = larger(veil.post, on)
				}
			}
		}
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

	step(hero: Framed, lock: Option.Option<Framed>, dt: number) {
		for (const veil of this.list) veil.start()
		const n = this.count(hero, this.room.close, 0)
		this.shut = n > 2 ? this.shut + dt : 0
		this.wall = false
		const other = Option.getOrUndefined(lock)
		if (Predicate.isNotUndefined(other)) {
			// Both searches borrow the same panels. Compare their identity, not every plane and vertex.
			const both = this.together(this.around.take(other.place, 4, dt))
			this.wall = this.walled(other, both)
			this.veil = this.count(other, both, 1) > 2 ? this.veil + dt : 0
		} else {
			this.veil = 0
		}
		this.poles(hero, 0)
		if (Predicate.isNotUndefined(other)) this.poles(other, 1)
		if (Array.isArrayEmpty(this.list)) return
		this.list = Array.filter(this.list, veil => {
			veil.weigh(dt, veil.who === 1 ? this.veil : this.shut)
			if (veil.stay > 0) return true
			veil.show(HOLES)
			if (veil.hits > 0 || veil.post > 0) return true
			this.seen.delete(veil.wall)
			return false
		})
		this.opens = pipe(
			this.list,
			Array.filter(veil => veil.stay > 0),
			Array.sortWith(Struct.get('rank'), Order.flip(Number.Order)),
			Array.map((veil, index) => veil.show(index)),
			Array.take(HOLES)
		)
	}

	// Do not queue a parasol over the fighter behind four disappearing obstructions.
	private fading() {
		return pipe(
			this.holes,
			Array.filter(hole => !Option.exists(hole.wall, wall => Array.some(this.opens, veil => wall === veil.wall))),
			Array.findFirst(hole => hole.age > 0)
		)
	}

	openings(dt: number, rate: number) {
		for (const hole of this.holes) hole.age += dt
		for (const veil of this.opens) {
			pipe(
				this.holes,
				Array.findFirst(hole => Option.exists(hole.wall, one => one === veil.wall)),
				Option.orElse(() => Array.findFirst(this.holes, hole => hole.empty && hole.age > 0.05)),
				Option.orElse(() => (veil.urgent ? this.fading() : Option.none())),
				Option.map(hole => {
					hole.take(veil)
				})
			)
		}
		return Array.flatMap(this.holes, hole => {
			hole.step(dt, rate)
			return hole.empty ? [] : Array.map(Option.toArray(hole.wall), wall => hole.opening(wall))
		})
	}
}
