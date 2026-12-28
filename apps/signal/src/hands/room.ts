// The arm of the camera. It shortens and rises before it meets a wall. Small things
// open instead; low earth under the lens never can.
import {Array, MutableRef, Number, Option} from 'effect'

import {Panel} from './city-view.ts'
import type {Scenery} from './city-view.ts'

import {clamp, forRange, larger, smaller} from '#rules/math.ts'
import {Cut, Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

const THIN = /rail|awning|lantern|crown|tree top|cable|rope/u
const AIR = 0.3
const RINGS = [0, 0.15, 0.3, 0.5, 0.8, 1.2, 1.7, 2.3, 3, 4] as const
const SOONER = [0.1, 0.2, 0.3, 0.45, 0.6] as const
export const LEAST = 3.2
export const SPARE = 0.26
const SAMPLES = Array.range(1, 14)
const LENGTHS = Array.range(1, 12)
const BALL = Array.makeBy(26, index => {
	const y = 1 - (index + 0.5) / 13
	const s = Math.sqrt(1 - y * y)
	const angle = index * 2.39996
	return new Vec(s * Math.cos(angle), y, s * Math.sin(angle))
})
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

function beside(wall: Solid, at: Vec) {
	if (Number.decrement(at.y) > wall.y1 || at.y < wall.y0) return
	const x = at.x - wall.centre.x
	const z = at.z - wall.centre.z
	if (wall.radius > 0) {
		const d = Math.hypot(x, z)
		const length = d === 0 ? 1e-6 : d
		const by = wall.radius + 0.34 - length
		if (by > 0) at.put(at.x + (x / length) * by, at.y, at.z + (z / length) * by)
		return
	}
	const a = wall.axes[0]
	const b = wall.axes[1]
	const c = wall.axes[2]
	if (Math.abs(b.y) < 0.9) return
	const u = x * a.x + z * a.z
	const v = x * c.x + z * c.z
	const m = Math.abs(u) - wall.half.x - 0.34
	const k = Math.abs(v) - wall.half.z - 0.34
	if (m >= 0 || k >= 0) return
	const axis = m > k ? a : c
	const direction = m > k ? u : v
	const delta = -larger(m, k) * (direction < 0 ? -1 : 1)
	at.put(at.x + axis.x * delta, at.y, at.z + axis.z * delta)
}

export function rise(back: number, low: number) {
	const f = clamp((5.2 - back) / 2, 0, 1)
	const height = low + f * f * (3 - 2 * f) * larger(0, 3 - low)
	return back < LEAST ? larger(smaller(height, back), Math.sqrt(LEAST * LEAST - back * back)) : height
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

export function behind(at: Vec, yaw: number, back: number, over: number, side: number, out: Vec) {
	const s = Math.sin(yaw)
	const c = Math.cos(yaw)
	return out.put(at.x - s * back + c * side, at.y + over, at.z - c * back - s * side)
}

function refine(low: number, high: number, first: (at: number) => boolean) {
	const a = MutableRef.make(low)
	const b = MutableRef.make(high)
	forRange(0, 4, () => {
		const middle = (a.current + b.current) / 2
		if (first(middle)) a.current = middle
		else b.current = middle
	})
	return {high: b.current, low: a.current}
}

export class Room {
	private readonly end = new Vec()
	private readonly ray = new Ray()
	private readonly before = new Vec()
	private readonly gradient = new Vec()
	private readonly probe = new Vec()
	private readonly trial = new Vec()
	private readonly aheadAt = new Vec()
	private readonly knee = new Vec()
	private readonly around: Around
	private readonly land: Scenery
	private readonly broad = new Panels()
	private readonly test = new Panels()
	private big: readonly Solid[] = []
	close: readonly Solid[] = []
	readonly at = new Vec()
	readonly top = new Vec()
	readonly hips = new Vec()
	yaw = 0
	lift = 0

	constructor(land: Scenery) {
		this.land = land
		this.around = new Around(land)
	}

	near(dt: number, radius: number) {
		this.close = this.around.take(this.at, radius, dt)
		this.big = this.broad.within(this.close, large)
	}

	private part(a: Vec, b: Vec, r: number) {
		const gap = {value: 1}
		this.ray.set(a, b, r)
		for (const wall of this.big) if (this.ray.touches(wall)) gap.value = smaller(gap.value, fraction(wall, a, b, r))
		return gap.value
	}

	private meets(a: Vec, b: Vec, r: number) {
		this.ray.set(a, b, r)
		for (const wall of this.big) if (this.ray.touches(wall) && fraction(wall, a, b, r) < 1) return true
		return false
	}

	private clearance = 1
	private dips(a: Vec, b: Vec) {
		this.clearance = 1
		for (const i of SAMPLES) {
			const t = i / 14
			const y = a.y + (b.y - a.y) * t
			const ground = this.ground(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)
			const d = larger(-9, y - 0.2 - ground)
			if (d < 0) return (Number.decrement(i) + this.clearance / (this.clearance - d)) / 14
			this.clearance = d
		}
		return 1
	}

	floor(end: Vec) {
		return this.land.ground(end.x, end.z)
	}
	private ground(x: number, z: number) {
		return this.land.ground(Math.floor(x * 4 + 0.5) / 4, Math.floor(z * 4 + 0.5) / 4)
	}

	arm(back: number, over: number) {
		return this.part(this.at, behind(this.at, this.yaw, back, over, 0, this.end), AIR)
	}

	private fits(at: Vec, yaw: number, back: number, low: number) {
		const end = behind(at, yaw, back, rise(back, low) + this.lift, 0, this.end)
		return !this.meets(at, end, AIR) && this.dips(at, end) >= 1
	}
	// Twelve lengths from longest to shortest, then four bisections at the first free one.
	fit(at: Vec, yaw: number, deep: number, low: number) {
		if (this.fits(at, yaw, deep, low)) return deep
		for (const i of LENGTHS) {
			const free = deep * (1 - i / 12)
			if (this.fits(at, yaw, free, low)) {
				return refine(free, free + deep / 12, back => this.fits(at, yaw, back, low)).low
			}
		}
		const best = {back: 0, far: 0}
		for (const i of LENGTHS) {
			const back = (deep * i) / 12
			const over = rise(back, low) + this.lift
			const end = behind(at, yaw, back, over, 0, this.end)
			const far = smaller(this.part(at, end, AIR), this.dips(at, end)) * Math.hypot(back, over)
			if (far > best.far) {
				best.far = far
				best.back = back
			}
		}
		return best.back
	}

	ahead(velocity: Vec, turn: number, deep: number, low: number) {
		const radius = Number.increment((Math.abs(velocity.x) + Math.abs(velocity.z)) * 0.6)
		const walls = this.test.within(this.big, wall => !sheet(wall) && wall.beside(this.at.x, this.at.z, radius))
		const best = {back: deep}
		for (const seconds of SOONER) {
			const next = this.aheadAt.sum(this.at, velocity, seconds)
			for (const wall of walls) beside(wall, next)
			for (const wall of walls) beside(wall, next)
			best.back = smaller(best.back, this.fit(next, this.yaw + turn * smaller(seconds, 0.35), deep, low))
		}
		return best.back
	}

	crest(back: number, over: number, velocity: Vec) {
		const go = larger(1.5, Math.hypot(velocity.x, velocity.z))
		const most = MutableRef.make(0)
		forRange(3, 15, i => {
			const u = i / 14
			const end = behind(this.at, this.yaw, back * u, over * u, 0, this.end)
			const y = this.ground(end.x, end.z) - this.at.y
			most.current = larger(most.current, (y + clamp(y + 1.6 + 0.25, 0.25, 0.7)) / u - over)
			most.current = larger(most.current, y + 0.9 - over - (smaller(0, velocity.y) * (1 - u) * back) / go)
		})
		return smaller(most.current, 4)
	}

	// See down to his knees, else thighs, else hips. No lift if even 2.7 m more won't do it.
	overlook(back: number, over: number) {
		for (const height of [0.4, 0.6, 0.9]) {
			const knee = this.knee.put(this.at.x, this.at.y - 1.6 + height, this.at.z)
			const blocked = (extra: number) =>
				this.meets(knee, behind(this.at, this.yaw, back, over + extra, 0, this.end), 0.06)
			const extra = MutableRef.make(0)
			while (extra.current <= 2.7 && blocked(extra.current)) extra.current += 0.3
			if (extra.current === 0) return 0
			if (extra.current <= 2.7) return refine(extra.current - 0.3, extra.current, blocked).high + 0.05
		}
		return 0
	}

	clear(offset: Vec, air: number, yaw = this.yaw, earth = 0) {
		const end = behind(this.at, yaw, offset.x, offset.y, offset.z, this.end)
		return (
			!this.meets(this.at, end, air) &&
			(earth === 0 || this.dips(this.at, end) >= 1) &&
			(!this.meets(this.top, end, 0.05) || !this.meets(this.hips, end, 0.05))
		)
	}

	nearest(to: Vec, out: Vec, least = 2.6, most = 4) {
		for (const radius of RINGS) {
			if (radius > most) break
			for (const q of BALL) {
				const test = this.trial.sum(to, q, radius)
				const length = test.length()
				if (
					test.x >= 0 &&
					test.y >= -0.4 &&
					length >= least &&
					length <= 7.2 &&
					this.clear(test, SPARE + 0.03, this.yaw, 1)
				) {
					return Option.some(out.set(test))
				}
				if (radius === 0) break
			}
		}
		return Option.none<Vec>()
	}

	// Push straight away from each face, estimating its normal by a small step on each axis.
	spare(offset: Vec) {
		const at = behind(this.at, this.yaw, offset.x, offset.y, offset.z, this.end)
		const was = this.before.set(at)
		const close = this.test.within(
			this.big,
			wall => wall.beside(at.x, at.z, 1.6) && at.y >= wall.y0 - 1.6 && at.y <= wall.y1 + 1.6
		)
		forRange(0, 4, () => {
			for (const wall of close) {
				const d = apart(wall, at)
				if (d < SPARE) {
					const gradient = this.gradient.put(
						apart(wall, this.probe.put(at.x + 0.02, at.y, at.z)) - d,
						apart(wall, this.probe.put(at.x, at.y + 0.02, at.z)) - d,
						apart(wall, this.probe.put(at.x, at.y, at.z + 0.02)) - d
					)
					if (gradient.length() >= 1e-6) at.add(gradient.unit(), SPARE + 0.01 - d)
				}
			}
		})
		return at.distance(was) < 1e-4 ? Option.none<Vec>() : Option.some(at)
	}
}
