// Test only along the line chosen by the player. Small things open instead.
import {Array, Number} from 'effect'

import {Panel} from './city-view.ts'
import type {Scenery} from './city-view.ts'

import {larger, smaller} from '#rules/math.ts'
import {Cut, Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const THIN = /rail|awning|lantern|crown|tree top|cable|rope/u
const AIR = 0.3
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
	if (sheet(wall)) return wall.distance(at)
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

// A wall containing the source of the ray cannot cut it. Leave a little air at each face.
function fraction(wall: Solid, a: Vec, b: Vec, r: number) {
	const d = apart(wall, a)
	return d > 0 && through(wall, a, b, smaller(r, d * 0.97)) ? CUT.from : 1
}
export class Room {
	private readonly end = new Vec()
	private readonly ahead = new Vec()
	private readonly ray = new Ray()
	private readonly around: Around
	private readonly land: Scenery
	private readonly broad = new Panels()
	private big: readonly Solid[] = []
	close: readonly Solid[] = []
	readonly at = new Vec()
	clear = 1
	constructor(land: Scenery) {
		this.land = land
		this.around = new Around(land)
	}

	private near(dt: number, radius: number) {
		this.close = this.around.take(this.at, radius, dt)
		this.big = this.broad.within(this.close, large)
	}

	private part(a: Vec, b: Vec, r: number) {
		const gap = {value: 1}
		this.ray.set(a, b, r)
		for (const wall of this.big) if (this.ray.touches(wall)) gap.value = smaller(gap.value, fraction(wall, a, b, r))
		return gap.value
	}

	private clearance = 1
	private dips(a: Vec, b: Vec) {
		this.clearance = 1
		for (const i of SAMPLES) {
			const t = i / 14
			const y = a.y + (b.y - a.y) * t
			const ground = this.land.ground(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)
			const d = larger(-9, y - 0.2 - ground)
			if (d < 0) return (Number.decrement(i) + this.clearance / (this.clearance - d)) / 14
			this.clearance = d
		}
		return 1
	}

	reach(delta: Vec, velocity: Vec, dt: number) {
		this.near(dt, 10)
		const end = this.end.sum(this.at, delta)
		this.clear = smaller(this.part(this.at, end, AIR), this.dips(this.at, end))
		const soon = this.ahead.sum(this.at, velocity, smaller(0.23, 2 / larger(1, velocity.length())))
		return smaller(this.clear, this.part(soon, end.sum(soon, delta), AIR))
	}
}
