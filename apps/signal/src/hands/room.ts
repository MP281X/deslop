// Test only along the line chosen by the player.
import {Array, HashSet, Number} from 'effect'

import type {Land} from '#rules/land.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import {Cut, Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {structureOf} from '#rules/structures.ts'
import {Vec} from '#rules/vector.ts'

const CLEARANCE = 0.22
const SAMPLES = Array.range(1, 14)
const WAY = new Way()
const CUT = new Cut()

// A handrail or a lamp hides nobody.
const THIN = HashSet.make('lantern', 'parapet', 'post', 'rail', 'stall')

export function large(wall: Solid) {
	if (HashSet.has(THIN, wall.name)) return false
	if (wall.radius > 0) return wall.radius > 0.3

	return (
		(wall.half.x > 0.3 && wall.half.y > 0.3) ||
		(wall.half.y > 0.3 && wall.half.z > 0.3) ||
		(wall.half.x > 0.3 && wall.half.z > 0.3)
	)
}

// A trunk is thicker in the picture than in the way, and nothing can be seen through one before the lens.
function isTrunk(wall: Solid) {
	return structureOf(wall).sort === 'tree' && wall.radius > 0.15
}

function apart(wall: Solid, at: Vec) {
	return wall.gap(at.x, at.y, at.z, WAY).d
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
	private readonly land: Land
	private readonly was = new Vec(1e9)
	private age = 0
	private radius = 0
	private all: readonly Solid[] = []
	private readonly near = new Panels()
	constructor(land: Land) {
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

export class Room {
	private readonly end = new Vec()
	private readonly ray = new Ray()
	private readonly around: Around
	readonly land: Land

	close: readonly Solid[] = []
	readonly at = new Vec()
	private readonly from = new Vec()
	constructor(land: Land) {
		this.land = land
		this.around = new Around(land)
	}

	private readonly sample = new Vec()
	stop = 1
	private groundLimit = 1
	shortest = 0

	// The arm brushes past a corner before its centre line meets it. Probe
	// outward along the arm, so sideways movement takes up the slack too.
	private brush(wall: Solid, delta: Vec, ceiling: number) {
		const away = apart(wall, this.from)
		if (away <= 0) return ceiling
		const pad = smaller(0.32, away * 0.6)
		if (!isTrunk(wall) && CUT.through(wall, this.from, this.end)) {
			this.stop = smaller(this.stop, larger(0, CUT.from - 0.045))
		}
		const limit = {value: smaller(this.stop, ceiling)}
		const radius = smaller(away, 1.8)
		for (const i of SAMPLES) {
			const t = i / 14
			if (t > limit.value + 0.08) break
			const point = this.sample.sum(this.from, delta, t)
			// A horizontal street under the arm cannot push it in sideways.
			const d = larger(apart(wall, point), (point.y - wall.y1) * 1.6)
			limit.value = smaller(limit.value, t + (1 - t) * clamp((d - pad) / (radius - pad)))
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
	// How much of the arm fits, from 0 to 1, here and where he will be in a moment: over a lip the ground would cut it off
	// from one picture to the next.
	reach(delta: Vec, next: Vec, dt: number) {
		this.close = this.around.take(this.at, 10, dt)
		this.fits(this.before(next), delta)
		const soon = this.stop
		const later = this.groundLimit
		const now = this.fits(this.at, delta)
		this.shortest = larger(1.65, delta.length() * smaller(later, this.groundLimit))
		return smaller(soon, now)
	}

	// A crown over him is no roof.
	roofed(head: Vec, high: number) {
		return Array.some(
			this.close,
			wall =>
				large(wall) &&
				structureOf(wall).sort !== 'tree' &&
				wall.y0 > head.y &&
				wall.y0 < head.y + high &&
				wall.beside(head.x, head.z, 0) &&
				wall.covers(head.x, head.z)
		)
	}

	// He gets no further than the next wall.
	private before(next: Vec) {
		const free = {value: 1}
		for (const wall of this.close) {
			if (large(wall) && CUT.through(wall, this.at, next)) free.value = smaller(free.value, CUT.from)
		}
		return next.between(this.at, next, larger(0, free.value - 0.1))
	}

	private fits(from: Vec, delta: Vec) {
		this.from.set(from)
		const end = this.end.sum(from, delta)
		this.ray.set(from, end, 1.8)

		const limit = {value: this.dips(from, end)}
		this.groundLimit = this.stop
		for (const wall of this.close) {
			if (this.ray.touches(wall) && (large(wall) || isTrunk(wall))) {
				limit.value = smaller(limit.value, this.brush(wall, delta, limit.value))
			}
		}
		return limit.value
	}
}
