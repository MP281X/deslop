// Test only along the line chosen by the player.
import {Array, Number, Option} from 'effect'

import {feel} from './feel.ts'

import type {Land} from '#rules/land.ts'
import {clamp, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Cut, Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {structureOf} from '#rules/structures.ts'
import {Vec} from '#rules/vector.ts'

const CLEARANCE = 0.22
const SAMPLES = Array.range(1, 14)
const WAY = new Way()
const CUT = new Cut()

export function large(wall: Solid) {
	// A rock may stand as a post, and be metres thick.
	if (wall.radius > 0) return wall.radius > (structureOf(wall).hides ? 0.3 : 0.8)
	if (!structureOf(wall).hides) return false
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

// The lens slows down before it lies on the ground.
function cushion(gap: number) {
	const soft: number = feel.camera.lens.soft
	if (gap <= -soft) return 0
	return gap >= soft ? gap : (gap + soft) ** 2 / (4 * soft)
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
	private readonly was = new Vec(1e9)
	private age = 0
	private radius = 0
	private all: readonly Solid[] = []
	private readonly near = new Panels()
	take(land: Land, at: Vec, r: number, dt: number) {
		// A planted camera can have a moving wall behind it.
		if (Option.getOrUndefined(land.fort)?.carriage.nearby(at.x, at.z, r) === true) this.age = 1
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
			this.all = land.near(at.x, at.z, r + 2.5)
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
	land: Land

	close: readonly Solid[] = []
	readonly at = new Vec()
	private readonly from = new Vec()
	constructor(land: Land) {
		this.land = land
		this.around = new Around()
	}

	private readonly sample = new Vec()
	stop = 1
	private groundLimit = 1
	// Metres the ground lifts the lens, and the seconds of this picture.
	private lifted = 0
	// How high it was.
	private high = 0
	private passed = 0
	shortest = 0
	// He flies past things: what is narrow goes by beside the lens instead of pushing it in.
	flies = false
	private slip = 0
	private raised = 0

	private passes(wall: Solid) {
		return this.flies && larger(wall.x1 - wall.x0, wall.z1 - wall.z0) < feel.camera.rope.slips.narrow
	}

	// On a slope the earth would push the lens into his back: while he flies the whole arm goes up over it instead.
	climbs(delta: Vec, next: Vec, dt: number) {
		const over: typeof feel.camera.rope.over = feel.camera.rope.over
		this.at.y = larger(this.at.y, this.land.ground(this.at.x, this.at.z) + over.least)
		const want = this.flies ? smaller(over.most, larger(this.under(this.at, delta), this.under(next, delta))) : 0
		this.raised += (want - this.raised) * (1 - Math.exp(-dt * (want > this.raised ? over.up : over.down)))
		delta.put(delta.x, delta.y + this.raised, delta.z)
	}

	// How much higher the far end has to be for all of the arm to clear the earth.
	private under(from: Vec, delta: Vec) {
		return Array.reduce(SAMPLES, 0, (most, i) => {
			const t = i / 14
			const earth = this.land.ground(from.x + delta.x * t, from.z + delta.z * t)
			return larger(most, (earth + feel.camera.rope.over.clears * smooth(t, 0, 0.15) - from.y - delta.y * t) / t)
		})
	}

	// Steps aside from what he has just flown past, so that it neither hides him nor stops the lens.
	beside(eye: Vec, delta: Vec, dt: number) {
		const slips: typeof feel.camera.rope.slips = feel.camera.rope.slips
		const flat = larger(1e-6, Math.hypot(delta.x, delta.z))
		const [dx, dz] = [delta.x / flat, delta.z / flat]
		const want = Array.reduce(this.close, 0, (most, wall) => {
			if (!this.passes(wall) || !(large(wall) || isTrunk(wall)) || wall.y1 < eye.y - 0.4 || wall.y0 > eye.y + 0.4) {
				return most
			}
			const x = (wall.x0 + wall.x1) / 2 - eye.x
			const z = (wall.z0 + wall.z1) / 2 - eye.z
			const along = x * dx + z * dz
			const across = x * dz - z * dx
			const wide = larger(wall.x1 - wall.x0, wall.z1 - wall.z0) / 2 + slips.beside
			const near = smooth(along, wide + slips.behind, wide * 0.5) * smooth(along, -slips.before, -slips.before * 0.4)
			const by = larger(0, wide - Math.abs(across)) * near * (across > 0 ? -1 : 1)
			return Math.abs(by) > Math.abs(most) ? by : most
		})
		const to = this.sample.put(eye.x + want * dz, eye.y, eye.z - want * dx)
		const shut = Array.some(this.close, wall => !this.passes(wall) && large(wall) && CUT.through(wall, this.at, to))
		this.slip += ((shut ? 0 : want) - this.slip) * (1 - Math.exp(-dt * slips.rate))
		eye.put(eye.x + this.slip * dz, eye.y, eye.z - this.slip * dx)
		// Radians to turn so that he stays where he was in the picture.
		return Math.atan2(this.slip, larger(1, Math.hypot(this.at.x - eye.x, this.at.z - eye.z)))
	}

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

	// A low orbit can outrun the spring on a hill, and over a lip he falls out from under the arm: the lens rides on the
	// ground without turning, and sinks back. Only where that takes it too high is the last safe point nearer to him.
	settle(out: Vec, delta: Vec, arm: number, length: number) {
		this.high = out.y
		const eye = out.sum(this.at, delta, arm / length)
		const gap = larger(cushion(this.over(eye)), this.lifted - feel.camera.lens.sinks * this.passed)
		if (gap <= feel.camera.lens.high) {
			this.lifted = gap
			eye.y += larger(0, gap)
			return arm
		}
		const span = {hi: arm, lo: 0}
		while (span.hi - span.lo > 0.01) {
			const x = (span.lo + span.hi) * 0.5
			if (this.over(eye.sum(this.at, delta, x / length)) > smaller(feel.camera.lens.high, 0.27 * x)) span.hi = x
			else span.lo = x
		}
		this.lifted = larger(0, this.over(eye.sum(this.at, delta, span.lo / length)))
		eye.y += this.lifted
		return span.lo
	}

	// How far the ground, and a little room over it, comes up over the lens. So does a rock it was above.
	private over(eye: Vec) {
		return (
			CLEARANCE -
			eye.y +
			Array.reduce(this.close, this.land.ground(eye.x, eye.z), (top, wall) =>
				this.tops(wall, eye) ? larger(top, wall.top(eye.x, eye.z)) : top
			)
		)
	}

	private tops(wall: Solid, eye: Vec) {
		// A roof it was above, before he went under it, is none of these, nor the floor he came down through.
		return (
			!this.passes(wall) &&
			wall.y0 < this.at.y &&
			wall.top(eye.x, eye.z) < smaller(this.high, eye.y + feel.camera.lens.high) &&
			large(wall) &&
			wall.beside(eye.x, eye.z, 0) &&
			wall.covers(eye.x, eye.z)
		)
	}

	// How much of the arm fits, from 0 to 1, here and where he will be in a moment: over a lip the ground would cut it off
	// from one picture to the next.
	reach(delta: Vec, next: Vec, dt: number) {
		this.passed = dt
		this.close = this.around.take(this.land, this.at, 10, dt)
		this.fits(this.before(next), delta)
		const soon = this.stop
		const later = this.groundLimit
		const now = this.fits(this.at, delta)
		// High on a lip it goes on to the edge and sinks behind him.
		const least = lerp(1.65, 0.4, smooth(this.lifted, 0.2, 0.7))
		const earth = smaller(later, this.groundLimit)
		this.shortest = larger(least, delta.length() * (this.lifted > 0.2 ? smaller(earth, now) : earth))
		return smaller(soon, now)
	}

	// Whether the earth itself comes between the eye and a point.
	buries(point: Vec, eye: Vec) {
		return (
			this.groundLimit < 1 &&
			Array.some(SAMPLES, i => {
				const at = this.sample.between(point, eye, i / 14)
				return this.land.ground(at.x, at.z) > at.y
			})
		)
	}

	// Metres of air over his head, at most so many. A crown over him is no roof.
	headroom(head: Vec, most: number) {
		return Array.reduce(this.close, most, (free, wall) =>
			large(wall) &&
			structureOf(wall).sort !== 'tree' &&
			wall.y0 > head.y &&
			wall.beside(head.x, head.z, 0) &&
			wall.covers(head.x, head.z)
				? smaller(free, wall.y0 - head.y)
				: free
		)
	}

	// How much of an arm is free of walls and earth, from 0 to 1.
	clear(delta: Vec) {
		const end = this.end.sum(this.at, delta)
		// What stops the arm he has is not to be forgotten for this.
		const stop = this.stop
		this.dips(this.at, end)
		const earth = this.stop
		this.stop = stop
		return Array.reduce(this.close, earth, (free, wall) =>
			large(wall) && CUT.through(wall, this.at, end) ? smaller(free, CUT.from) : free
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
			if (!this.passes(wall) && this.ray.touches(wall) && (large(wall) || isTrunk(wall))) {
				limit.value = smaller(limit.value, this.brush(wall, delta, limit.value))
			}
		}
		return limit.value
	}
}
