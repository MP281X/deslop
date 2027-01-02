// Test only along the line chosen by the player.
import {Array, Number} from 'effect'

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
	if (wall.name === 'wall') return true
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

function turnTo(
	head: Vec,
	frame: {readonly bx: number; readonly bz: number; readonly cx: number; readonly cz: number}
) {
	const wantYaw = Math.atan2(head.x - frame.cx, head.z - frame.cz)
	const curYaw = Math.atan2(-frame.bx, -frame.bz)
	return Math.atan2(Math.sin(wantYaw - curYaw), Math.cos(wantYaw - curYaw))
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
	soon = 1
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
	private closeLift = 0
	private closeSide = 1
	private closeSlip = 0

	private passes(wall: Solid) {
		return this.flies && larger(wall.x1 - wall.x0, wall.z1 - wall.z0) < feel.camera.rope.slips.narrow
	}

	// Gather nearby solids once at the start of the step so headroom, pivot clamping and raycasts share one view.
	gather(at: Vec, dt: number) {
		this.passed = dt
		this.close = this.around.take(at, 10, dt)
	}

	// Keep the camera pivot in clear air reachable from the hero's body so rays never start inside walls or ceilings.
	place(anchor: Vec, want: Vec) {
		this.at.between(anchor, want, this.freeSpan(anchor, want, {skipPassing: true, start: 1}))
	}

	// Share of [from, to] that stays CLEARANCE away from nearby walls.
	private freeSpan(from: Vec, to: Vec, options: {readonly skipPassing: boolean; readonly start: number}) {
		return Array.reduce(this.close, options.start, (free, wall) => {
			if ((options.skipPassing && this.passes(wall)) || !large(wall)) return free
			const away = apart(wall, from)
			if (away <= 0) return free
			const grow = smaller(CLEARANCE, larger(0, away - 0.005))
			return CUT.through(wall, from, to, grow) ? smaller(free, CUT.from) : free
		})
	}

	// On a slope the earth would push the lens into his back: while he flies the whole arm goes up over it instead.
	climbs(delta: Vec, next: Vec, dt: number) {
		const over: typeof feel.camera.rope.over = feel.camera.rope.over
		const ceiling = this.at.y + this.ceilingClear(this.at)
		this.at.y = larger(this.at.y, smaller(ceiling, this.land.ground(this.at.x, this.at.z) + over.least))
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
		const shut = !this.eyeClear(to.x, to.y, to.z)
		this.slip += ((shut ? 0 : want) - this.slip) * (1 - Math.exp(-dt * slips.rate))
		const moved = this.sample.put(eye.x + this.slip * dz, eye.y, eye.z - this.slip * dx)
		if (!this.eyeClear(moved.x, moved.y, moved.z)) this.slip = 0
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
		if (!isTrunk(wall)) {
			const grow = smaller(CLEARANCE, larger(0, away - 0.005))
			if (away < CLEARANCE && delta.x * WAY.x + delta.y * WAY.y + delta.z * WAY.z < 0) {
				this.stop = 0
			} else if (CUT.through(wall, this.from, this.end, grow)) {
				this.stop = smaller(this.stop, larger(0, CUT.from))
			}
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
	// ground without turning, and sinks back. Only where that takes it too high, or into a ceiling or wall, is the last safe
	// point nearer to him.
	settle(out: Vec, delta: Vec, arm: number, length: number) {
		this.high = out.y
		const eye = out.sum(this.at, delta, arm / length)
		const cap = this.liftCap(eye)
		const need = this.over(eye)
		const gap = smaller(cap, larger(cushion(need), this.lifted - feel.camera.lens.sinks * this.passed))
		if (need <= cap && this.eyeClear(eye.x, eye.y + larger(0, gap), eye.z)) {
			this.lifted = larger(0, gap)
			eye.y += this.lifted
			return arm
		}
		const span = {hi: arm, lo: 0}
		while (span.hi - span.lo > 0.01) {
			const x = (span.lo + span.hi) * 0.5
			eye.sum(this.at, delta, x / length)
			const c = smaller(0.27 * x, this.liftCap(eye))
			const n = this.over(eye)
			const lift = larger(0, n)
			if (n > c || !this.eyeClear(eye.x, eye.y + lift, eye.z)) span.hi = x
			else span.lo = x
		}
		eye.sum(this.at, delta, span.lo / length)
		this.lifted = clamp(this.over(eye), 0, this.liftCap(eye))
		eye.y += this.lifted
		return span.lo
	}

	// If a wall pressed the eye right against the hero, lift smoothly clear above his hood (or step smoothly aside under low ceilings).
	raiseClose(eye: Vec, head: Vec, delta: Vec, dt: number) {
		const need = eye.distance(head) < 0.58 ? larger(0, head.y + 0.58 - eye.y) : 0
		this.closeLift = need > this.closeLift ? need : this.closeLift * Math.exp(-dt * 6)
		if (this.closeLift > 0.005) {
			this.closeLift = this.liftClear(eye, smaller(this.closeLift, this.ceilingClear(eye)))
			eye.put(eye.x, eye.y + this.closeLift, eye.z)
		}
		return this.stepAside(eye, head, delta, dt)
	}

	private liftClear(eye: Vec, free: number) {
		if (free <= 0.005) return 0
		if (this.eyeClear(eye.x, eye.y + free, eye.z)) return free
		const span = {hi: free, lo: 0}
		while (span.hi - span.lo > 0.02) {
			const mid = (span.lo + span.hi) * 0.5
			if (this.eyeClear(eye.x, eye.y + mid, eye.z)) span.lo = mid
			else span.hi = mid
		}
		return span.lo
	}

	private stepAside(eye: Vec, head: Vec, delta: Vec, dt: number) {
		const flat = larger(1e-6, Math.hypot(delta.x, delta.z))
		const [bx, bz] = [delta.x / flat, delta.z / flat]
		const [rx, rz] = [-bz, bx]
		if (eye.distance(head) < 0.49) {
			const needSide = Math.sqrt(larger(0.09, 0.52 * 0.52 - (eye.y - head.y) ** 2))
			return this.pickAside(eye, head, {bx, bz, dists: [needSide, 0.52, 0.42], rx, rz})
		}
		if (Math.abs(this.closeSlip) <= 0.005) return 0
		this.closeSlip *= Math.exp(-dt * 6)
		const cx = eye.x + rx * this.closeSlip
		const cz = eye.z + rz * this.closeSlip
		if (eye.y >= this.land.ground(cx, cz) + CLEARANCE && this.eyeClear(cx, eye.y, cz)) {
			eye.put(cx, eye.y, cz)
			return turnTo(head, {bx, bz, cx, cz})
		}
		this.closeSlip = 0
		return 0
	}

	private pickAside(
		eye: Vec,
		head: Vec,
		basis: {
			readonly bx: number
			readonly bz: number
			readonly dists: readonly number[]
			readonly rx: number
			readonly rz: number
		}
	) {
		const tries = Array.flatMap(basis.dists, d => [
			{d, sign: this.closeSide},
			{d, sign: -this.closeSide}
		])
		for (const next of tries) {
			const cx = eye.x + next.sign * basis.rx * next.d
			const cz = eye.z + next.sign * basis.rz * next.d
			if (eye.y >= this.land.ground(cx, cz) + CLEARANCE && this.eyeClear(cx, eye.y, cz)) {
				this.closeSide = next.sign
				this.closeSlip = next.sign * next.d
				eye.put(cx, eye.y, cz)
				return turnTo(head, {bx: basis.bx, bz: basis.bz, cx, cz})
			}
		}
		return 0
	}

	// Maximum vertical lift at eye without entering an overhead solid or rising straight over the hero's head.
	private liftCap(eye: Vec) {
		const flat = Math.hypot(eye.x - this.at.x, eye.z - this.at.z)
		const angleCap = larger(0, flat * 0.85 - (eye.y - this.at.y))
		return smaller(smaller(feel.camera.lens.high, angleCap), this.ceilingClear(eye))
	}

	// How many metres eye can rise before reaching within CLEARANCE of any blocking solid overhead.
	private ceilingClear(eye: Vec) {
		return Array.reduce(this.close, feel.camera.lens.high, (free, wall) => {
			if (this.passes(wall) || !large(wall) || wall.y1 <= eye.y || !wall.beside(eye.x, eye.z, CLEARANCE)) return free
			if (wall.away(eye.x, eye.z, WAY).d >= CLEARANCE) return free
			return smaller(free, larger(0, wall.y0 - CLEARANCE - eye.y))
		})
	}

	// Whether a candidate eye point keeps CLEARANCE from every blocking solid and unobstructed sight from this.at.
	private eyeClear(x: number, y: number, z: number) {
		const pt = this.sample.put(x, y, z)
		return !Array.some(this.close, wall => {
			if (this.passes(wall) || !large(wall)) return false
			if (wall.gap(x, y, z, WAY).d < CLEARANCE - 0.005) return true
			const away = apart(wall, this.at)
			return away > 0 && CUT.through(wall, this.at, pt, smaller(CLEARANCE * 0.5, away * 0.5))
		})
	}

	// How far the ground, and a little room over it, comes up over the lens. So does a rock it was above.
	private over(eye: Vec) {
		return (
			CLEARANCE -
			eye.y +
			Array.reduce(this.close, this.land.ground(eye.x, eye.z), (top, wall) =>
				this.tops(wall, eye) ? larger(top, wall.y1) : top
			)
		)
	}

	private tops(wall: Solid, eye: Vec) {
		// A roof it was above, before he went under it, is none of these, nor stairs or floor slabs inside a building.
		return (
			!this.passes(wall) &&
			wall.name !== 'steps' &&
			wall.name !== 'flight' &&
			wall.name !== 'slab' &&
			wall.y0 < this.at.y &&
			wall.y1 < smaller(this.high, eye.y + feel.camera.lens.high) &&
			large(wall) &&
			wall.beside(eye.x, eye.z, 0) &&
			wall.covers(eye.x, eye.z) &&
			!CUT.through(wall, this.at, eye, 0)
		)
	}

	// How much of the arm fits, from 0 to 1, here and where he will be in a moment: over a lip the ground would cut it off
	// from one picture to the next.
	reach(delta: Vec, next: Vec, dt: number) {
		this.passed = dt
		const soonSoft = this.fits(this.before(next), delta)
		this.soon = this.stop
		const later = this.groundLimit
		const now = this.fits(this.at, delta)
		// High on a lip it goes on to the edge and sinks behind him.
		const least = lerp(1.65, 0.4, smooth(this.lifted, 0.2, 0.7))
		const earth = smaller(later, this.groundLimit)
		this.shortest = larger(least, delta.length() * (this.lifted > 0.2 ? smaller(earth, now) : earth))
		return smaller(soonSoft, now)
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
		return this.freeSpan(this.at, end, {skipPassing: false, start: earth})
	}

	// He gets no further than the next wall.
	private before(next: Vec) {
		const free = this.freeSpan(this.at, next, {skipPassing: false, start: 1})
		return next.between(this.at, next, larger(0, free - 0.1))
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
