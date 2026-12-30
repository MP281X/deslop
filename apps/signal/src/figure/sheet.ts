// A cloth that hangs from one bone: points that remember where they were, held to each other by links.
import {Array, Number, Predicate} from 'effect'

import {Knots, writeRotation} from './knots.ts'

import {clamp, f32, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Rig} from '#rules/skeleton.ts'
import type {Vec} from '#rules/vector.ts'

// Metres a point may go in one picture.
const FASTEST = 0.12
const PASSES = [0, 1, 2, 3] as const

export type Cut = {
	// The bone's number in the order the look binds them.
	readonly bone: number
	// Whether it goes round the body.
	readonly closed: boolean
	readonly cols: number
	readonly drag: number
	// How far down the hem always hangs.
	readonly flat: number
	// Which of the capsules it lies on.
	readonly hits: readonly number[]
	readonly joint: Vec3
	// Its points in the body's own space.
	readonly rest: readonly number[]
	readonly rows: number
	// Metres its hem may stray from where the bone would have it.
	readonly stray: number
}

export type Air = {
	readonly doze: number
	readonly dt: number
	// 1 for a body nothing holds up any more.
	readonly slack: number
	readonly time: number
	readonly wind: Vec
}

// What the cloth lies on, with all that a test of it asks for.
export class Capsule {
	dx = 0
	dy = 0
	dz = 0
	middleX = 0
	middleY = 0
	middleZ = 0
	// The square of how far from its middle it can touch anything.
	outer = 0
	radius = 0
	radiusSq = 0
	share = 0
	x = 0
	y = 0
	z = 0

	lay(a: Vec, b: Vec, radius: number) {
		this.radius = radius
		this.radiusSq = radius * radius
		this.x = a.x
		this.y = a.y
		this.z = a.z
		this.dx = b.x - a.x
		this.dy = b.y - a.y
		this.dz = b.z - a.z
		const far = this.dx * this.dx + this.dy * this.dy + this.dz * this.dz
		this.share = 1 / (far + 1e-9)
		this.middleX = this.x + this.dx * 0.5
		this.middleY = this.y + this.dy * 0.5
		this.middleZ = this.z + this.dz * 0.5
		const reach = 0.5 * Math.sqrt(far) + radius
		this.outer = reach * reach
	}
}

type Link = {readonly from: number; readonly hold: number; readonly length: number; readonly to: number}

// Every coat cut from one pattern has the same constraints. Only Torn
// paper changes rest lengths in flight; its working copy stays local.
const patterns = new WeakMap<
	Cut,
	{
		readonly from: Int32Array
		readonly holds: Float32Array
		readonly lengths: Float32Array
		readonly shares: Float32Array
		readonly to: Int32Array
	}
>()

export class Sheet extends Knots {
	protected readonly cut: Cut
	// Metres along the cloth to the row that is held.
	protected readonly far: Float32Array
	private first = true
	protected readonly goal: Float32Array
	private readonly goalPinned: Float32Array
	private last = 0
	// The links as five rows of numbers: both ends, length squared, hold, and the first end's share of the way.
	protected readonly from: Int32Array
	private readonly holds: Float32Array
	protected lengths: Float32Array
	private readonly shares: Float32Array
	protected readonly to: Int32Array
	protected readonly rest: Float32Array
	private readonly rot = new Float32Array(9)
	// Precomputed per-point tables to keep division and modulo out of inner loops.
	private readonly rowShare: Float32Array
	private readonly tiltShare: Float32Array
	private readonly topOf: Int32Array
	protected readonly maxFar: Float32Array
	protected readonly maxFarSq: Float32Array
	// Where the numbers of the first row that moves begin.
	private readonly start: number

	constructor(cut: Cut) {
		super(cut.cols * cut.rows)
		this.cut = cut
		const count = cut.cols * cut.rows
		this.start = cut.cols * 3
		this.rest = Float32Array.from(cut.rest, (value, index) => value - (cut.joint[index % 3] ?? 0))
		this.goal = new Float32Array(this.rest.length)
		this.goalPinned = this.goal.subarray(0, this.start)
		this.far = new Float32Array(count)
		this.rowShare = new Float32Array(count)
		this.tiltShare = new Float32Array(count)
		this.topOf = new Int32Array(count)
		this.maxFar = new Float32Array(count)
		this.maxFarSq = new Float32Array(count)
		const lastRow = Number.decrement(cut.rows)
		forRange(cut.cols, count, i => {
			const len = this.between(i, i - cut.cols)
			this.far[i] = len
			const row = Math.floor(i / cut.cols)
			this.rowShare[i] = row / lastRow
			this.tiltShare[i] = smaller(1, row / 2)
			this.topOf[i] = (i % cut.cols) * 3
			const most = len * 1.04
			this.maxFar[i] = most
			this.maxFarSq[i] = most * most
		})
		const pattern = patterns.get(cut) ?? this.pattern(cut)
		this.from = pattern.from
		this.to = pattern.to
		this.holds = pattern.holds
		this.shares = pattern.shares
		this.lengths = pattern.lengths
	}

	private pattern(cut: Cut) {
		const links = this.links()
		const pattern = {
			from: Int32Array.from(links, link => link.from * 3),
			holds: Float32Array.from(links, link => link.hold),
			lengths: Float32Array.from(links, link => link.length * link.length),
			shares: Float32Array.from(links, link => {
				if (link.from < cut.cols) return 0
				return link.to < cut.cols ? 1 : 0.5
			}),
			to: Int32Array.from(links, link => link.to * 3)
		}
		patterns.set(cut, pattern)
		return pattern
	}

	private between(i: number, j: number) {
		const dx = f32(this.rest, i * 3) - f32(this.rest, j * 3)
		const dy = f32(this.rest, Number.increment(i * 3)) - f32(this.rest, Number.increment(j * 3))
		const dz = f32(this.rest, i * 3 + 2) - f32(this.rest, j * 3 + 2)
		return Math.hypot(dx, dy, dz)
	}

	// Down the cloth, across it, and over every second row, so that it does not fold sharply.
	private links() {
		const cols = this.cut.cols
		const down = Array.makeBy(cols * Number.decrement(this.cut.rows), nth => this.link(nth, nth + cols, 1))
		const across = Array.flatMap(Array.range(1, Number.decrement(this.cut.rows)), row =>
			Array.makeBy(this.cut.closed ? cols : Number.decrement(cols), col =>
				this.link(row * cols + col, row * cols + (Number.increment(col) % cols), 0.55)
			)
		)
		const over = Array.makeBy(cols * (this.cut.rows - 2), nth => this.link(nth, nth + 2 * cols, 0.12))
		return [...down, ...(cols > 1 ? across : []), ...over]
	}

	private link(from: number, to: number, hold: number) {
		return {from, hold, length: this.between(from, to), to} satisfies Link
	}

	// What was before counts as nearer or farther, which is a push.
	puff(x: number, y: number, z: number) {
		const loop = {i: this.cut.cols}
		while (loop.i < this.far.length) {
			const j = loop.i * 3
			const share = f32(this.rowShare, loop.i)
			this.old[j] = f32(this.old, j) + x * share
			this.old[Number.increment(j)] = f32(this.old, Number.increment(j)) - y * share
			this.old[j + 2] = f32(this.old, j + 2) + z * share
			loop.i += 1
		}
	}

	step(rig: Rig, capsules: readonly Capsule[], air: Air) {
		this.hang(rig)
		this.drift(air)
		const rub = 0.3 + 0.6 * air.slack
		this.pull()
		this.land(rig, rub)
		this.stay(air.slack)
		this.pull()
		this.lie(capsules)
		this.land(rig, rub)
		this.pull()
		this.lie(capsules)
		this.land(rig, rub)
		// A limp body's hem hangs no more, and never into the ground.
		if (this.cut.flat > 0 && air.slack < 1) {
			this.hem(this.cut.flat * (1 - air.slack) - air.slack)
			this.land(rig, 0)
		}
		for (const _ of PASSES) {
			this.land(rig, 0)
			this.gather()
			this.shorten()
		}
		if (air.doze > 0) this.doze(air.doze, this.start, this.points.length)
	}

	private lie(capsules: readonly Capsule[]) {
		for (const hit of this.cut.hits) {
			const capsule = capsules[hit]
			if (Predicate.isNotUndefined(capsule)) this.press(capsule)
		}
	}

	private hang(rig: Rig) {
		this.aim(rig)
		if (this.first) {
			this.points.set(this.goal)
			this.old.set(this.goal)
			this.first = false
		} else {
			this.points.set(this.goalPinned)
		}
	}

	// Where the bone would have every point, were the cloth stiff.
	protected aim(rig: Rig) {
		const bone = rig.bones[this.cut.bone]
		if (Predicate.isUndefined(bone)) return
		writeRotation(bone.turn, this.rot)
		const m0 = f32(this.rot, 0)
		const m1 = f32(this.rot, 1)
		const m2 = f32(this.rot, 2)
		const m3 = f32(this.rot, 3)
		const m4 = f32(this.rot, 4)
		const m5 = f32(this.rot, 5)
		const m6 = f32(this.rot, 6)
		const m7 = f32(this.rot, 7)
		const m8 = f32(this.rot, 8)
		const loop = {j: 0}
		while (loop.j < this.rest.length) {
			const u = f32(this.rest, loop.j)
			const v = f32(this.rest, Number.increment(loop.j))
			const t = f32(this.rest, loop.j + 2)
			this.goal[loop.j] = m0 * u + m1 * v + m2 * t + bone.at.x
			this.goal[Number.increment(loop.j)] = m3 * u + m4 * v + m5 * t + bone.at.y
			this.goal[loop.j + 2] = m6 * u + m7 * v + m8 * t + bone.at.z
			loop.j += 3
		}
	}

	protected drift(air: Air) {
		const keep = (Math.exp(-(this.cut.drag + air.slack * 5) * air.dt) * air.dt) / (this.last > 0 ? this.last : air.dt)
		this.last = air.dt
		const dt2 = air.dt * air.dt
		const px = air.wind.x * dt2
		const py = (air.wind.y - 9.81) * dt2
		const pz = air.wind.z * dt2
		const loop = {j: this.start}
		while (loop.j < this.points.length) {
			this.stepAxis(loop.j, keep, px)
			this.stepAxis(Number.increment(loop.j), keep, py)
			this.stepAxis(loop.j + 2, keep, pz)
			loop.j += 3
		}
	}

	private stepAxis(j: number, keep: number, push: number) {
		const was = f32(this.points, j)
		this.points[j] = was + clamp(was - f32(this.old, j), -FASTEST, FASTEST) * keep + push
		this.old[j] = was
	}

	private stay(slack: number) {
		const span = this.cut.stray + slack * 1.2
		const loop = {i: this.cut.cols}
		while (loop.i < this.far.length) {
			const j = loop.i * 3
			const most = span * f32(this.rowShare, loop.i) + 0.02
			const x = f32(this.points, j) - f32(this.goal, j)
			const y = f32(this.points, Number.increment(j)) - f32(this.goal, Number.increment(j))
			const z = f32(this.points, j + 2) - f32(this.goal, j + 2)
			const far = x * x + y * y + z * z
			if (far > most * most) this.offsetPoint(j, x, y, z, Number.decrement(most / Math.sqrt(far)))
			loop.i += 1
		}
	}

	private offsetPoint(j: number, x: number, y: number, z: number, k: number) {
		this.points[j] = f32(this.points, j) + x * k
		this.points[Number.increment(j)] = f32(this.points, Number.increment(j)) + y * k
		this.points[j + 2] = f32(this.points, j + 2) + z * k
	}

	private pull() {
		const loop = {l: 0}
		while (loop.l < this.from.length) {
			this.pullLink(
				this.from[loop.l] ?? 0,
				this.to[loop.l] ?? 0,
				f32(this.lengths, loop.l),
				f32(this.holds, loop.l),
				f32(this.shares, loop.l),
				1
			)
			loop.l += 1
		}
	}

	// Every point out of one capsule.
	private press(s: Capsule) {
		const loop = {j: this.start}
		while (loop.j < this.points.length) {
			const a = f32(this.points, loop.j)
			const b = f32(this.points, Number.increment(loop.j))
			const c = f32(this.points, loop.j + 2)
			const mx = a - s.middleX
			const my = b - s.middleY
			const mz = c - s.middleZ
			if (mx * mx + my * my + mz * mz <= s.outer) {
				const u = clamp(((a - s.x) * s.dx + (b - s.y) * s.dy + (c - s.z) * s.dz) * s.share)
				const x = a - s.x - s.dx * u
				const y = b - s.y - s.dy * u
				const z = c - s.z - s.dz * u
				const near = x * x + y * y + z * z
				if (near < s.radiusSq && near > 1e-10) {
					this.offsetPoint(loop.j, x, y, z, Number.decrement(s.radius / Math.sqrt(near)))
				}
			}
			loop.j += 3
		}
	}

	// On the ground he stands on it rubs.
	private land(rig: Rig, rub: number) {
		const floor = 0.015 / rig.normal.y + rig.ground
		const loop = {j: this.start}
		while (loop.j < this.points.length) {
			const low =
				floor +
				rig.slope.x * (f32(this.points, loop.j) - rig.slope.atX) +
				rig.slope.z * (f32(this.points, loop.j + 2) - rig.slope.atZ)
			this.clampGround(loop.j, low, rub)
			loop.j += 3
		}
	}

	// A capsule can spread neighbouring columns apart. Gather the weft
	// before drawing the vertical links taut, leaving compressed folds alone.
	private gather() {
		const down = this.cut.cols * Number.decrement(this.cut.rows)
		const end = this.from.length - this.cut.cols * (this.cut.rows - 2)
		const loop = {l: down}
		while (loop.l < end) {
			const i = this.from[loop.l] ?? 0
			const j = this.to[loop.l] ?? 0
			const x = f32(this.points, i) - f32(this.points, j)
			const y = f32(this.points, Number.increment(i)) - f32(this.points, Number.increment(j))
			const z = f32(this.points, i + 2) - f32(this.points, j + 2)
			const d = x * x + y * y + z * z
			const most = f32(this.lengths, loop.l) * 1.04 ** 2
			if (d > most) {
				const k = (1 - Math.sqrt(most / d)) / 2
				this.offsetPoint(i, x, y, z, -k)
				this.offsetPoint(j, x, y, z, k)
			}
			loop.l += 1
		}
	}

	// Starting at the fixed seam, limit each link, not just the distance
	// to the seam: a fold above the knee cannot pay for a stretched hem.
	private shorten() {
		const loop = {i: this.cut.cols}
		while (loop.i < this.far.length) {
			const j = loop.i * 3
			const t = j - this.start
			const wx = f32(this.points, j) - f32(this.points, t)
			const wy = f32(this.points, Number.increment(j)) - f32(this.points, Number.increment(t))
			const wz = f32(this.points, j + 2) - f32(this.points, t + 2)
			const far = wx * wx + wy * wy + wz * wz
			if (far > f32(this.maxFarSq, loop.i)) {
				const k = f32(this.maxFar, loop.i) / Math.sqrt(far)
				this.placeFrom(j, t, wx * k, wy * k, wz * k)
			}
			loop.i += 1
		}
	}

	private placeFrom(j: number, t: number, wx: number, wy: number, wz: number) {
		this.points[j] = f32(this.points, t) + wx
		this.points[Number.increment(j)] = f32(this.points, Number.increment(t)) + wy
		this.points[j + 2] = f32(this.points, t + 2) + wz
	}

	// The heavy hem hangs down even after the last touch.
	private hem(flat: number) {
		const loop = {i: this.cut.cols}
		while (loop.i < this.far.length) {
			const j = loop.i * 3
			const j1 = Number.increment(j)
			const t = this.topOf[loop.i] ?? 0
			const wx = f32(this.points, j) - f32(this.points, t)
			const wy = f32(this.points, j1) - f32(this.points, Number.increment(t))
			const wz = f32(this.points, j + 2) - f32(this.points, t + 2)
			const farSq = wx * wx + wy * wy + wz * wz
			const far = Math.sqrt(farSq)
			const low = -flat * f32(this.tiltShare, loop.i) * far
			const over = low - wy
			if (over < 0 && far > 0.02) {
				const wide = Math.hypot(wx, wz)
				const share = Math.sqrt(larger(0, farSq - low * low)) / (wide > 0 ? wide : 1)
				this.placeFrom(j, t, wx * share, low, wz * share)
				this.old[j1] = f32(this.old, j1) + over
			}
			loop.i += 1
		}
	}
}
