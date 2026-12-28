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

export function slim(wall: Solid) {
	if (wall instanceof Panel && wall.sheet) return false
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
	if (wall instanceof Panel && wall.sheet) return wall.distance(at)
	return wall.gap(at.x, at.y, at.z, WAY).d
}

function through(wall: Solid, a: Vec, b: Vec, r = 0) {
	return wall instanceof Panel && wall.sheet ? wall.crosses(CUT, a, b, r) : CUT.through(wall, a, b, r)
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
	const [a, b, c] = wall.axes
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

// Gather once round a moving body; the padded area holds until it has moved 1.75 m.
export class Around {
	private readonly land: Scenery
	private readonly was = new Vec(1e9)
	private age = 0
	private radius = 0
	private all: readonly Solid[] = []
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
		return Array.filter(this.all, wall => {
			const x = larger(0, larger(wall.x0 - at.x, at.x - wall.x1))
			const z = larger(0, larger(wall.z0 - at.z, at.z - wall.z1))
			return x * x + z * z < r * r
		})
	}
}

// A wall containing the source of the ray cannot cut it. Leave a little air at each face.
function fraction(wall: Solid, a: Vec, b: Vec, r: number) {
	if (
		wall.x0 > larger(a.x, b.x) + r ||
		wall.x1 < smaller(a.x, b.x) - r ||
		wall.z0 > larger(a.z, b.z) + r ||
		wall.z1 < smaller(a.z, b.z) - r ||
		wall.y0 > larger(a.y, b.y) + r ||
		wall.y1 < smaller(a.y, b.y) - r
	) {
		return 1
	}
	const d = apart(wall, a)
	return d > 0 && through(wall, a, b, smaller(r, d * 0.97)) ? CUT.from : 1
}

export function behind(at: Vec, yaw: number, back: number, over: number, side = 0) {
	const s = Math.sin(yaw)
	const c = Math.cos(yaw)
	return new Vec(at.x - s * back + c * side, at.y + over, at.z - c * back - s * side)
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
	private readonly around: Around
	private readonly land: Scenery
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
		this.big = Array.filter(this.close, large)
	}

	private part(a: Vec, b: Vec, r: number) {
		return Array.reduce(this.big, 1, (free, wall) => smaller(free, fraction(wall, a, b, r)))
	}

	private meets(a: Vec, b: Vec, r: number) {
		return Array.some(this.big, wall => fraction(wall, a, b, r) < 1)
	}

	private dips(a: Vec, b: Vec) {
		const last = MutableRef.make(1)
		for (const i of SAMPLES) {
			const t = i / 14
			const y = a.y + (b.y - a.y) * t
			const ground = this.ground(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)
			const d = larger(-9, y - 0.2 - ground)
			if (d < 0) return (Number.decrement(i) + last.current / (last.current - d)) / 14
			last.current = d
		}
		return 1
	}

	floor(end: Vec) {
		return this.land.ground(end.x, end.z)
	}
	private ground(x: number, z: number) {
		return this.land.ground(Number.round(x * 4, 0) / 4, Number.round(z * 4, 0) / 4)
	}

	arm(back: number, over: number) {
		return this.part(this.at, behind(this.at, this.yaw, back, over), AIR)
	}

	// Twelve lengths from longest to shortest, then four bisections at the first free one.
	fit(at: Vec, yaw: number, deep: number, low: number) {
		const clear = (back: number) => {
			const end = behind(at, yaw, back, rise(back, low) + this.lift)
			return !this.meets(at, end, AIR) && this.dips(at, end) >= 1
		}
		if (clear(deep)) return deep
		for (const i of LENGTHS) {
			const free = deep * (1 - i / 12)
			if (clear(free)) return refine(free, free + deep / 12, clear).low
		}
		const best = {back: 0, far: 0}
		for (const i of LENGTHS) {
			const back = (deep * i) / 12
			const over = rise(back, low) + this.lift
			const end = behind(at, yaw, back, over)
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
		const walls = Array.filter(
			this.big,
			wall => !(wall instanceof Panel && wall.sheet) && wall.beside(this.at.x, this.at.z, radius)
		)
		return Array.reduce(SOONER, deep, (back, seconds) => {
			const next = new Vec().sum(this.at, velocity, seconds)
			forRange(0, 2, () => {
				for (const wall of walls) beside(wall, next)
			})
			return smaller(back, this.fit(next, this.yaw + turn * smaller(seconds, 0.35), deep, low))
		})
	}

	crest(back: number, over: number, velocity: Vec) {
		const go = larger(1.5, Math.hypot(velocity.x, velocity.z))
		const most = MutableRef.make(0)
		forRange(3, 15, i => {
			const u = i / 14
			const end = behind(this.at, this.yaw, back * u, over * u)
			const y = this.ground(end.x, end.z) - this.at.y
			most.current = larger(most.current, (y + clamp(y + 1.6 + 0.25, 0.25, 0.7)) / u - over)
			most.current = larger(most.current, y + 0.9 - over - (smaller(0, velocity.y) * (1 - u) * back) / go)
		})
		return smaller(most.current, 4)
	}

	// See down to his knees, else thighs, else hips. No lift if even 2.7 m more won't do it.
	overlook(back: number, over: number) {
		for (const height of [0.4, 0.6, 0.9]) {
			const knee = new Vec(this.at.x, this.at.y - 1.6 + height, this.at.z)
			const blocked = (extra: number) => this.meets(knee, behind(this.at, this.yaw, back, over + extra), 0.06)
			const extra = MutableRef.make(0)
			while (extra.current <= 2.7 && blocked(extra.current)) extra.current += 0.3
			if (extra.current === 0) return 0
			if (extra.current <= 2.7) return refine(extra.current - 0.3, extra.current, blocked).high + 0.05
		}
		return 0
	}

	clear(offset: Vec, air: number, yaw = this.yaw, earth = 0) {
		const end = behind(this.at, yaw, offset.x, offset.y, offset.z)
		return (
			!this.meets(this.at, end, air) &&
			(earth === 0 || this.dips(this.at, end) >= 1) &&
			(!this.meets(this.top, end, 0.05) || !this.meets(this.hips, end, 0.05))
		)
	}

	nearest(to: Vec, least = 2.6, most = 4) {
		for (const radius of RINGS) {
			if (radius > most) break
			for (const q of BALL) {
				const test = new Vec().sum(to, q, radius)
				const length = test.length()
				if (
					test.x >= 0 &&
					test.y >= -0.4 &&
					length >= least &&
					length <= 7.2 &&
					this.clear(test, SPARE + 0.03, this.yaw, 1)
				) {
					return Option.some(test)
				}
				if (radius === 0) break
			}
		}
		return Option.none<Vec>()
	}

	// Push straight away from each face, estimating its normal by a small step on each axis.
	spare(offset: Vec) {
		const at = behind(this.at, this.yaw, offset.x, offset.y, offset.z)
		const was = new Vec().set(at)
		const close = Array.filter(
			this.big,
			wall => wall.beside(at.x, at.z, 1.6) && at.y >= wall.y0 - 1.6 && at.y <= wall.y1 + 1.6
		)
		forRange(0, 4, () => {
			for (const wall of close) {
				const d = apart(wall, at)
				if (d < SPARE) {
					const gradient = new Vec(
						apart(wall, new Vec(at.x + 0.02, at.y, at.z)) - d,
						apart(wall, new Vec(at.x, at.y + 0.02, at.z)) - d,
						apart(wall, new Vec(at.x, at.y, at.z + 0.02)) - d
					)
					if (gradient.length() >= 1e-6) at.add(gradient.unit(), SPARE + 0.01 - d)
				}
			}
		})
		return at.distance(was) < 1e-4 ? Option.none<Vec>() : Option.some(at)
	}
}
