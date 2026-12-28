// Test only along the line chosen by the player. Small things open instead.
import {Array, Number} from 'effect'

import {Panel} from './city-view.ts'
import type {Scenery} from './city-view.ts'

import {clamp, larger, smaller} from '#rules/math.ts'
import {Cut, Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const THIN = /rail|awning|lantern|crown|tree top|cable|rope/u
const CLEARANCE = 0.22
const SAMPLES = Array.range(1, 14)
const WAY = new Way()
const CUT = new Cut()

export function large(wall: Solid) {
	if (wall instanceof Panel) return wall.large && wall.name !== 'grove'
	if (THIN.test(wall.name)) return false
	if (wall.radius > 0) return wall.radius > 0.3

	return (
		(wall.half.x > 0.3 && wall.half.y > 0.3) ||
		(wall.half.y > 0.3 && wall.half.z > 0.3) ||
		(wall.half.x > 0.3 && wall.half.z > 0.3)
	)
}

// An acute sheet's padded planes can reach beyond its bounds at a corner.
export function sheet(wall: Solid): wall is Panel {
	return wall instanceof Panel && wall.sheet
}

export function slim(wall: Solid) {
	if (sheet(wall)) return false
	if (wall.half.y <= 0.45) return false
	if (wall.radius > 0) return wall.radius <= 0.2
	return (
		wall.x1 - wall.x0 < 0.6 &&
		wall.z1 - wall.z0 < 0.6 &&
		(Math.abs(wall.axes[0].y) > 0.9 || wall.half.x <= 0.2) &&
		Math.abs(wall.axes[1].y) > 0.9 &&
		(Math.abs(wall.axes[2].y) > 0.9 || wall.half.z <= 0.2)
	)
}

export function apart(wall: Solid, at: Vec) {
	if (sheet(wall)) {
		// The planes of a triangle can extend metres beyond an acute corner.
		// Its bounding box supplies three more pairs of separating planes.
		const x = larger(wall.x0 - at.x, at.x - wall.x1)
		const y = larger(wall.y0 - at.y, at.y - wall.y1)
		const z = larger(wall.z0 - at.z, at.z - wall.z1)
		return larger(larger(x, y), larger(z, wall.distance(at)))
	}
	return wall.gap(at.x, at.y, at.z, WAY).d
}

function through(wall: Solid, a: Vec, b: Vec, r = 0) {
	return sheet(wall) ? wall.crosses(CUT, a, b, r) : CUT.through(wall, a, b, r)
}
export function cuts(wall: Solid, a: Vec, b: Vec, r = 0) {
	return through(wall, a, b, r) && (CUT.from > 0 || r === 0 || through(wall, a, b))
}

// Temporary groups used during one camera step. Keep their backing stores for the next picture.
export class Panels {
	private readonly items = Array.empty<Solid>()
	within(walls: readonly Solid[], accepts: (wall: Solid) => boolean) {
		const cursor = {n: 0}
		for (const wall of walls) {
			if (accepts(wall)) {
				this.items[cursor.n] = wall
				cursor.n += 1
			}
		}
		this.items.length = cursor.n
		return this.items
	}
}

// Gather once round a moving body; the padded area holds until it has moved 1.75 m.
export class Around {
	private readonly land: Scenery
	private readonly was = new Vec(1e9)
	private age = 0
	private radius = 0
	private all: readonly Solid[] = []
	private readonly near = new Panels()
	constructor(land: Scenery) {
		this.land = land
	}
	take(at: Vec, r: number, dt: number) {
		this.age += dt
		if (
			Math.abs(at.x - this.was.x) >= 1.75 ||
			Math.abs(at.z - this.was.z) >= 1.75 ||
			Math.abs(at.y - this.was.y) >= 2.5 ||
			r > this.radius + 0.25 ||
			this.age >= 0.5
		) {
			this.was.set(at)
			this.radius = r
			this.age = 0
			this.all = this.land.near(at.x, at.z, r + 2.5)
		}
		return this.near.within(this.all, wall => {
			const x = larger(0, larger(wall.x0 - at.x, at.x - wall.x1))
			const z = larger(0, larger(wall.z0 - at.z, at.z - wall.z1))
			return x * x + z * z < r * r
		})
	}
}

// Bound a whole ray once, rather than computing the same extents for hundreds of walls.
class Ray {
	private readonly low = new Vec()
	private readonly high = new Vec()

	set(a: Vec, b: Vec, r: number) {
		this.low.put(smaller(a.x, b.x) - r, smaller(a.y, b.y) - r, smaller(a.z, b.z) - r)
		this.high.put(larger(a.x, b.x) + r, larger(a.y, b.y) + r, larger(a.z, b.z) + r)
	}

	touches(wall: Solid) {
		return (
			wall.x0 <= this.high.x &&
			wall.x1 >= this.low.x &&
			wall.z0 <= this.high.z &&
			wall.z1 >= this.low.z &&
			wall.y0 <= this.high.y &&
			wall.y1 >= this.low.y
		)
	}
}

function tread(wall: Solid) {
	return wall.name === 'stair' || wall.name === 'step'
}

export class Room {
	private lift = 0
	private rise = 0
	stairs = false
	private readonly end = new Vec()
	private readonly ray = new Ray()
	private readonly around: Around
	private readonly land: Scenery

	close: readonly Solid[] = []
	readonly at = new Vec()
	constructor(land: Scenery) {
		this.land = land
		this.around = new Around(land)
	}

	private readonly sample = new Vec()
	stop = 1
	private groundLimit = 1
	shortest = 0

	// Let the eye clear a flight without changing either angle. Move both
	// ends of the arm together, gently releasing the lift over the landing.
	private climb(delta: Vec, dt: number, state: {readonly reset: boolean}) {
		const end = this.end.sum(this.at, delta)
		this.stairs = false
		const target = {lift: 0}
		for (const wall of this.close) {
			if (tread(wall) && through(wall, this.at, end, 1.65)) {
				this.stairs = true
				if (through(wall, this.at, end, 0.6)) {
					const under = delta.y > 0 ? CUT.from : CUT.to
					target.lift = larger(target.lift, wall.y1 + 0.55 - this.at.y - delta.y * under)
				}
			}
		}
		const aim = smaller(0.78, target.lift)
		const gap = this.lift - aim
		const rate = gap < 0 ? 14 : 7
		const decay = state.reset ? 0 : Math.exp(-dt * rate)
		const slope = this.rise + rate * gap
		this.lift = aim + (gap + slope * dt) * decay
		this.rise = (this.rise - rate * slope * dt) * decay
		this.at.y += this.lift
	}
	private overhead(wall: Solid) {
		// Stalls and sloping roofs also come through as floors. Exclude tall
		// terrace blocks and stair landings so open street stairs keep their distance.
		if (wall.y1 <= this.at.y) return false
		if (wall.name === 'roof' || wall.name === 'stall') return true
		return wall.name === 'floor' && wall.y1 > this.at.y + 1.2 && wall.y1 - wall.y0 <= 3.5
	}
	private clearance(wall: Solid, length: number, away: number, pad: number) {
		// Beside the round tower or right under a roof, stay in front of the
		// surface instead of pushing the lens inside it.
		if (wall.name === 'house' && wall.radius > 0) return smaller(0.8, larger(0.2, away - pad))
		return this.overhead(wall) ? smaller(1.35, larger(0.35, away - pad)) : length
	}
	private allow(minimum: number, distance: number) {
		if (minimum < this.shortest) this.shortest = smaller(this.shortest, larger(minimum, distance))
	}
	private skip(wall: Solid) {
		return (
			this.stairs &&
			(tread(wall) || (wall.name === 'floor' && !this.overhead(wall))) &&
			!through(wall, this.at, this.end, 0.06)
		)
	}
	// The arm brushes past a corner before its centre line meets it. Probe
	// outward along the arm, so sideways movement takes up the slack too.
	private brush(wall: Solid, delta: Vec, ceiling: number, length: number) {
		// Do not treat clear space above a stair or its landing as a wall.
		if (this.skip(wall)) return ceiling
		const away = apart(wall, this.at)
		if (away <= 0) return ceiling
		const pad = smaller(0.32, away * 0.6)
		const minimum = this.clearance(wall, length, away, pad)
		if (through(wall, this.at, this.end)) {
			const hit = larger(0, CUT.from - 0.045)
			this.stop = smaller(this.stop, hit)
			this.allow(minimum, length * hit)
		}
		const limit = {value: smaller(this.stop, ceiling)}
		const radius = smaller(away, 1.8)
		for (const i of SAMPLES) {
			const t = i / 14
			if (t > (minimum < this.shortest ? larger(limit.value, this.shortest / length) : limit.value) + 0.08) break
			const point = this.sample.sum(this.at, delta, t)
			// A horizontal street under the arm cannot push it in sideways.
			const d = larger(apart(wall, point), (point.y - wall.y1) * 1.6)
			const room = clamp((d - pad) / (radius - pad))
			const reach = t + (1 - t) * room
			this.allow(minimum, length * reach)
			limit.value = smaller(limit.value, reach)
		}
		return limit.value
	}
	// A ridge can pass under the middle of the arm while both ends are
	// clear. Use the same soft approach as for a corner, before contact.
	private dips(a: Vec, b: Vec) {
		const ground = {previous: 1, reach: 1}
		this.stop = 1
		for (const i of SAMPLES) {
			const t = i / 14
			const y = a.y + (b.y - a.y) * t
			const h = this.land.ground(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)
			const d = larger(-9, y - CLEARANCE - h)
			if (d < 0) {
				this.stop = (Number.decrement(i) + ground.previous / (ground.previous - d)) / 14
				return smaller(ground.reach, this.stop)
			}
			ground.reach = smaller(ground.reach, t + (1 - t) * clamp((d - 0.35) / 0.8))
			ground.previous = d
		}
		return ground.reach
	}

	// A low orbit can outrun the spring on a hill. Let the lens ride
	// just above the slope without turning it. At a cliff, find the
	// last safe point instead of lifting the player out of the picture.
	settle(out: Vec, delta: Vec, desired: number, length: number) {
		const arm = smaller(desired, length * this.groundLimit + 0.65)
		const eye = out.sum(this.at, delta, arm / length)
		if (arm === length) return arm
		const gap = this.land.ground(eye.x, eye.z) + CLEARANCE - eye.y
		if (gap <= 0.47) {
			eye.y += larger(0, gap)
			return arm
		}
		const span = {hi: arm, lo: 0}
		while (span.hi - span.lo > 0.01) {
			const x = (span.lo + span.hi) * 0.5
			eye.sum(this.at, delta, x / length)
			if (this.land.ground(eye.x, eye.z) + CLEARANCE > eye.y + smaller(0.47, 0.27 * x)) span.hi = x
			else span.lo = x
		}
		eye.sum(this.at, delta, span.lo / length)
		eye.y = larger(eye.y, this.land.ground(eye.x, eye.z) + CLEARANCE)
		return span.lo
	}
	reach(delta: Vec, dt: number, state: {readonly reset: boolean}, length: number) {
		this.close = this.around.take(this.at, 10, dt)
		this.climb(delta, dt, state)
		const end = this.end.sum(this.at, delta)
		this.ray.set(this.at, end, 1.8)

		const limit = {value: this.dips(this.at, end)}
		this.groundLimit = this.stop
		this.shortest = larger(1.65, length * this.groundLimit)
		for (const wall of this.close) {
			if (this.ray.touches(wall) && large(wall)) {
				limit.value = smaller(limit.value, this.brush(wall, delta, limit.value, length))
			}
		}
		return limit.value
	}
}
