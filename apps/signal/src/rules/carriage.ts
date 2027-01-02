// Moving stone is still a Solid: the same body, blade, rope, sight lines and camera query it.
// Keep the four corners and six bounds, rather than computing a new convex hull 120 times a second.
import {Array, Number, Predicate} from 'effect'

import type {Citadel, Joint} from './citadel.ts'
import type {Fighter} from './fighter.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Land} from './land.ts'
import {clamp, larger, smaller} from './math.ts'
import type {Vec3, Spot} from './math.ts'
import {SIDES, Solid, Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const CORNERS = [
	[-1, -1],
	[1, -1],
	[1, 1],
	[-1, 1]
] as const

const PLATFORM = {stand: true}
export class MovingStone extends Solid {
	private readonly corners = Array.makeBy(4, () => new Vec())
	part = -1
	readonly frame: Joint
	private readonly middle: Vec3
	private readonly size: Vec3
	constructor(frame: Joint, middle: Vec3, size: Vec3, options: {readonly stand: boolean}) {
		super({
			axes: [new Vec(1), new Vec(0, 1), new Vec(0, 0, 1)],
			centre: new Vec(),
			half: new Vec(...size),
			name: 'wall',
			radius: 0,
			stand: options.stand
		})
		this.frame = frame
		this.middle = middle
		this.size = size
	}

	step() {
		const joint = this.frame
		const [x, y, z] = this.size
		const [r, u, f] = this.axes
		r.set(joint.right)
		u.set(joint.up)
		f.set(joint.front)
		const h = y * joint.scale
		this.half.y = h
		const c = joint.point(this.centre, ...this.middle)
		const wide = Math.abs(r.x * x) + Math.abs(u.x * h) + Math.abs(f.x * z)
		const high = Math.abs(r.y * x) + Math.abs(u.y * h) + Math.abs(f.y * z)
		const deep = Math.abs(r.z * x) + Math.abs(u.z * h) + Math.abs(f.z * z)
		this.x0 = c.x - wide
		this.x1 = c.x + wide
		this.y0 = c.y - high
		this.y1 = c.y + high
		this.z0 = c.z - deep
		this.z1 = c.z + deep
		this.far = wide + deep
		this.stale = true
	}

	// Most walls in the broad phase never meet a body or ray. Only trace the edges of those that do.
	private stale = true
	override get outline() {
		if (!this.stale) return this.edges
		this.stale = false
		const [r, u, f] = this.axes
		const [x, , z] = this.size
		const c: Vec = this.centre
		const h: number = this.half.y
		Array.forEach(CORNERS, (corner, i) => {
			const [a, b] = corner
			this.corners[i]
				?.sum(c, r, x * a)
				.add(f, z * b)
				.add(u, h)
		})
		Array.forEach(this.edges, (edge, i) => {
			edge.place(this.corners[i] ?? c, this.corners[Number.increment(i) % 4] ?? c)
		})
		return this.edges
	}

	// Intersect the leaning wall at the height of the body, not the top of the tower.
	override side(x: number, y: number, z: number, way: Way) {
		const u = this.axes[1]
		const rise = clamp(
			this.half.y - (x - this.centre.x) * u.x - (y - this.centre.y) * u.y - (z - this.centre.z) * u.z,
			0,
			2 * this.half.y
		)
		return this.away(x + u.x * rise, z + u.z * rise, way)
	}

	override top(x: number, z: number) {
		const u = this.axes[1]
		return this.centre.y + (this.half.y - (x - this.centre.x) * u.x - (z - this.centre.z) * u.z) / larger(0.1, u.y)
	}

	override covers(x: number, z: number) {
		if (!this.beside(x, z, 0)) return false
		const [r, , f] = this.axes
		const dx = x - this.centre.x
		const dz = z - this.centre.z
		const dy = this.top(x, z) - this.centre.y
		return (
			Math.abs(dx * r.x + dy * r.y + dz * r.z) <= this.half.x && Math.abs(dx * f.x + dy * f.y + dz * f.z) <= this.half.z
		)
	}
}

export type Berth = {readonly local: Spot; readonly part: number}
export class Rider {
	part = -1
	readonly local = new Vec()
	private readonly by = new Vec()
	berth() {
		return {local: {x: this.local.x, y: this.local.y, z: this.local.z}, part: this.part} satisfies Berth
	}
	move(who: Fighter, joints: readonly Joint[]) {
		const joint = joints[this.part]
		if (Predicate.isUndefined(joint)) return

		const pos = joint.point(this.by, this.local.x, this.local.y, this.local.z)
		pos.difference(pos, who.place)
		who.ground.safe.add(pos)
		who.contact.left.add(pos)
		who.contact.triedAt.add(pos)
		who.drag(pos)
		who.rig.solid()
	}
	keep(tape: Tape) {
		tape.keep(this, 'part', 'local')
	}
}

export class Carriage {
	private readonly blocks: MovingStone[] = []
	private readonly floors: MovingStone[] = []
	private readonly sample = new Vec()
	private readonly way = new Way()
	private readonly shoes: MovingStone[] = []

	// A sole moves faster than a running body. Displace him as it descends, before contact
	// starts treating the space beneath it as an impassable ceiling.
	sweep(who: Fighter) {
		if (who.rider.part >= 0 || !this.nearby(who.place.x, who.place.z)) return
		this.update()
		const at: Vec = who.place
		const y = at.y + who.alt
		Array.forEach(this.shoes, shoe => {
			if (!shoe.beside(at.x, at.z, 0.5) || y + 3.1 < shoe.y0 || y >= shoe.top(at.x, at.z) - 0.45) return
			const way = shoe.side(at.x, y, at.z, this.way)
			if (way.d >= 0.46) return
			const by = smaller(0.25, 0.46 - way.d)
			who.drag(this.sample.put(way.x * by, 0, way.z * by))
			who.rig.solid()
		})
	}
	private readonly fort: Citadel
	private readonly land: Land
	constructor(fort: Citadel, land: Land) {
		this.fort = fort
		this.land = land
		this.bridge()
		this.legs()
	}
	private box(joint: Joint, at: Vec3, size: Vec3, options = PLATFORM) {
		const fort: Citadel = this.fort
		const block = new MovingStone(joint, at, size, options)
		Array.forEach(fort.joints, (part, i) => {
			if (part === joint && block.part < 0) block.part = i
		})
		this.blocks[this.blocks.length] = block

		if (options.stand) this.floors[this.floors.length] = block
		return block
	}
	private bridge() {
		const fort: Citadel = this.fort
		const deck: Joint = fort.deck
		this.box(deck, [0, -0.75, -1], [6.5, 0.75, 21])
		this.box(deck, [0, -4.75, -15], [6.5, 3.25, 7], {stand: false})
		this.box(deck, [0, -4.75, 14], [6.5, 3.25, 6], {stand: false})
		for (const s of SIDES) {
			this.box(deck, [6.35 * s, 0.78, -1], [0.3, 0.78, 21])
			this.box(deck, [0, 0.78, Number.decrement(s * 20.8)], [6.5, 0.78, 0.3])
			this.box(deck, [s * 5.6, 4.4, 3.4], [0.35, 4.4, 0.35])
			const h = s > 0 ? 7.4 : 5.2
			this.box(deck, [s * 4.3, h, 14], [1.95, h, 2.6])
			for (const z of [-9.8, 8.9]) this.box(deck, [s * 5.3, 1.3, z], [0.47, 1.3, 0.47])
			for (const piece of [
				[6.9, -6.8],
				[5.3, -4.7],
				[3.3, -3.3]
			] as const) {
				const [z, y] = piece
				this.box(deck, [0, (y - 1.5) / 2, s * z], [6.5, (-y - 1.5) / 2, 1.15], {stand: false})
			}
		}
		this.box(deck, [0, -2.05, 0], [6.5, 0.55, 2.2], {stand: false})
		this.box(deck, [0, 8.9, 3.4], [6, 0.36, 0.36])
		this.box(deck, [4.1, 2.2, -3.2], [2, 2.2, 3])
		this.box(deck, [4.1, 5.4, -3.2], [1.35, 1.2, 3])
		this.box(deck, [0, 7, 14], [2.5, 2, 1.8])
		this.box(fort.tower, [0, 9, 0], [4.4, 9, 4.4])
		this.box(fort.tower, [0, 18.25, 0], [5.75, 0.22, 5.75])
		this.box(fort.tower, [0, 22.7, 0], [3.55, 4.3, 3.55])
		this.box(fort.tower, [2.3, 28.6, -2.3], [1.5, 1.9, 1.5])
		for (const weight of fort.weights) this.box(weight, [0, -9, 0], [1.5, 1.7, 1.5])
	}
	private legs() {
		for (const leg of this.fort.legs) {
			this.shoes[this.shoes.length] = this.box(leg.foot, [0, 1.4, 0.7], [3.25, 1.45, 4.2])
			this.box(leg.foot, [0, 3.9, -0.8], [2.55, 1.8, 2.55])
			for (const y of [3.75, 11.25, 18.75, 26.25]) this.box(leg.mast, [0, y, 0], [1.42, 3.75, 1.42], {stand: false})
			for (const y of [7.5, 15, 22.5]) this.box(leg.mast, [0, y, 0], [2.9, 0.15, 2.9])
			this.box(leg.thigh, [0, 6, 0], [1.3, 6, 1.4], {stand: false})
			this.box(leg.thigh, [0, 12.5, 0], [2, 2, 2], {stand: false})
		}
	}
	time = -1
	version = 0
	step(now: number) {
		this.time = now
		this.version += 1
		this.stale = true
	}
	private stale = false
	private update() {
		if (!this.stale) return
		this.stale = false
		this.previous.x = Infinity
		for (const block of this.blocks) block.step()
	}
	nearby(x: number, z: number, r = 0) {
		const at: Vec = this.fort.deck.at
		return this.fort.active && Math.abs(at.x - x) < 39 + r && Math.abs(at.z - z) < 39 + r
	}
	near(x: number, z: number, r: number) {
		const fixed = this.land.near(x, z, r)
		if (!this.nearby(x, z, r)) return fixed
		this.update()
		return [...fixed, ...Array.filter(this.blocks, block => block.beside(x, z, r))]
	}
	// In the middle of the deck all eighteen probes under a stride hit the same plane.
	slope(place: Vec, rail: Vec) {
		if (!this.nearby(place.x, place.z)) return false
		const local = this.fort.deck.local(this.sample, place)
		if (Math.abs(local.y) > 0.001 || Math.abs(local.x) > 5 || local.z < -20 || local.z > 18) return false
		const up: Vec = this.fort.deck.up
		rail.put(-up.x / up.y, 0, -up.z / up.y)
		return true
	}
	// Adjacent stride probes share a broad phase. Invalidate once per pose, not once per foot.
	private readonly previous = new Vec(Infinity)
	private readonly candidates: MovingStone[] = []
	private under(x: number, z: number) {
		this.update()
		if (Math.abs(x - this.previous.x) <= 2 && Math.abs(z - this.previous.z) <= 2) return this.candidates
		this.previous.put(x, 0, z)
		this.candidates.length = 0
		for (const block of this.floors) if (block.beside(x, z, 2)) this.candidates[this.candidates.length] = block
		return this.candidates
	}
	private below(x: number, z: number, y: number) {
		// The bridge spans the whole upper storey. A ray which has hit it cannot see the moor below.
		const bridge = this.floors[0]
		const deck = bridge?.top(x, z) ?? Infinity
		return this.fort.fell === 0 && deck <= y + STEP_HEIGHT && bridge?.covers(x, z) === true
			? deck
			: this.land.floor(x, z, y)
	}
	floor(x: number, z: number, y: number) {
		if (!this.nearby(x, z)) return this.land.floor(x, z, y)
		this.update()
		const result = {high: this.below(x, z, y)}
		for (const block of this.under(x, z)) {
			if (block.y0 <= y + STEP_HEIGHT && block.y1 > result.high && block.covers(x, z)) {
				const top = block.top(x, z)
				result.high = top <= y + STEP_HEIGHT ? larger(result.high, top) : result.high
			}
		}
		return result.high
	}
	roof(x: number, z: number, y: number) {
		const roof = this.land.roof(x, z, y)
		if (!this.nearby(x, z)) return roof
		this.update()
		const result = {low: roof}
		for (const block of this.blocks) {
			if (block.y1 >= y && block.covers(x, z)) {
				const low = block.top(x, z) - (2 * block.half.y) / larger(0.1, block.axes[1].y)
				result.low = low >= y ? smaller(result.low, low) : result.low
			}
		}
		return result.low
	}
	board(who: Fighter) {
		const rider: Rider = who.rider
		const x: number = who.place.x
		const y: number = who.place.y
		const z: number = who.place.z
		const aboard = rider.part >= 0
		rider.part = -1
		if (!this.nearby(x, z) || (who.alt > 0 && !aboard)) return
		for (const block of this.under(x, z)) {
			if (block.covers(x, z) && Math.abs(y - block.top(x, z)) <= 0.04) {
				rider.part = block.part
				block.frame.local(rider.local, who.place)
				return
			}
		}
	}
}
