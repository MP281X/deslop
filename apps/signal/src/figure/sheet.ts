// A cloth that hangs from one bone: points that remember where they were, held to each other by links.
import {Array, Number, Predicate} from 'effect'

import {Knots} from './knots.ts'

import {exactExp, exactHypot} from '#rules/exact.ts'
import {atNum, clamp, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Rig} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

// Metres a point may go in one picture.
const FASTEST = 0.12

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
	share = 0
	x = 0
	y = 0
	z = 0

	lay(a: Vec, b: Vec, radius: number) {
		this.radius = radius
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

export class Sheet extends Knots {
	private readonly cut: Cut
	// Metres along the cloth to the row that is held.
	private readonly far: Float32Array
	private first = true
	private readonly goal: Float32Array
	private last = 0
	// The links as five rows of numbers: both ends, length squared, hold, and the first end's share of the way.
	private readonly from: Int32Array
	private readonly holds: Float32Array
	private readonly lengths: Float32Array
	private readonly shares: Float32Array
	private readonly to: Int32Array
	private readonly rest: Float32Array
	// Where the numbers of the first row that moves begin.
	private readonly start: number
	private readonly line = new Vec()

	constructor(cut: Cut) {
		super(cut.cols * cut.rows)
		this.cut = cut
		this.start = cut.cols * 3
		this.rest = Float32Array.from(cut.rest, (value, index) => value - (cut.joint[index % 3] ?? 0))
		this.goal = new Float32Array(this.rest.length)
		this.far = new Float32Array(cut.cols * cut.rows)
		forRange(cut.cols, this.far.length, i => {
			this.far[i] = atNum(this.far, i - cut.cols) + this.between(i, i - cut.cols)
		})
		const links = this.links()
		this.from = Int32Array.from(links, link => link.from * 3)
		this.to = Int32Array.from(links, link => link.to * 3)
		this.lengths = Float32Array.from(links, link => link.length * link.length)
		this.holds = Float32Array.from(links, link => link.hold)
		this.shares = Float32Array.from(links, link => {
			if (link.from < cut.cols) return 0
			return link.to < cut.cols ? 1 : 0.5
		})
	}

	private between(i: number, j: number) {
		return exactHypot(
			atNum(this.rest, i * 3) - atNum(this.rest, j * 3),
			atNum(this.rest, Number.increment(i * 3)) - atNum(this.rest, Number.increment(j * 3)),
			atNum(this.rest, i * 3 + 2) - atNum(this.rest, j * 3 + 2)
		)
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
		forRange(this.cut.cols, this.far.length, i => {
			const share = Math.floor(i / this.cut.cols) / Number.decrement(this.cut.rows)
			this.old[i * 3] = atNum(this.old, i * 3) + x * share
			this.old[Number.increment(i * 3)] = atNum(this.old, Number.increment(i * 3)) - y * share
			this.old[i * 3 + 2] = atNum(this.old, i * 3 + 2) + z * share
		})
	}

	step(rig: Rig, capsules: readonly Capsule[], air: Air) {
		this.hang(rig)
		this.drift(air)
		for (const round of [0, 1, 2]) {
			if (round === 1) this.stay(air.slack)
			this.pull()
			if (round > 0) this.lie(capsules)
			this.land(rig, 0.3 + 0.6 * air.slack)
			if (round === 2) this.shorten()
		}
		// A limp body's hem hangs no more, and never into the ground.
		if (this.cut.flat > 0 && air.slack < 1) {
			this.hem(this.cut.flat * (1 - air.slack) - air.slack)
			this.land(rig, 0)
		}
		if (air.doze > 0) this.doze(air.doze, this.start, this.points.length)
	}

	private lie(capsules: readonly Capsule[]) {
		for (const hit of this.cut.hits) {
			const capsule = capsules[hit]
			if (Predicate.isNotUndefined(capsule)) this.press(capsule)
		}
	}

	// Where the bone would have every point, were the cloth stiff.
	private hang(rig: Rig) {
		const bone = rig.bones[this.cut.bone]
		if (Predicate.isUndefined(bone)) return
		const m0 = 1 - 2 * (bone.turn.y * bone.turn.y + bone.turn.z * bone.turn.z)
		const m1 = 2 * (bone.turn.x * bone.turn.y - bone.turn.z * bone.turn.w)
		const m2 = 2 * (bone.turn.x * bone.turn.z + bone.turn.y * bone.turn.w)
		const m4 = 2 * (bone.turn.x * bone.turn.y + bone.turn.z * bone.turn.w)
		const m5 = 1 - 2 * (bone.turn.x * bone.turn.x + bone.turn.z * bone.turn.z)
		const m6 = 2 * (bone.turn.y * bone.turn.z - bone.turn.x * bone.turn.w)
		const m8 = 2 * (bone.turn.x * bone.turn.z - bone.turn.y * bone.turn.w)
		const m9 = 2 * (bone.turn.y * bone.turn.z + bone.turn.x * bone.turn.w)
		const m10 = 1 - 2 * (bone.turn.x * bone.turn.x + bone.turn.y * bone.turn.y)
		forRange(0, this.far.length, i => {
			const j = i * 3
			const u = atNum(this.rest, j)
			const v = atNum(this.rest, Number.increment(j))
			const t = atNum(this.rest, j + 2)
			this.goal[j] = m0 * u + m1 * v + m2 * t + bone.at.x
			this.goal[Number.increment(j)] = m4 * u + m5 * v + m6 * t + bone.at.y
			this.goal[j + 2] = m8 * u + m9 * v + m10 * t + bone.at.z
		})
		if (this.first) {
			this.points.set(this.goal)
			this.old.set(this.goal)
			this.first = false
		} else {
			this.points.set(this.goal.subarray(0, this.start))
		}
	}

	private drift(air: Air) {
		const keep = (exactExp(-(this.cut.drag + air.slack * 5) * air.dt) * air.dt) / (this.last > 0 ? this.last : air.dt)
		this.last = air.dt
		const push = [
			air.wind.x * air.dt * air.dt,
			(air.wind.y - 9.81) * air.dt * air.dt,
			air.wind.z * air.dt * air.dt
		] as const
		forRange(this.start, this.points.length, j => {
			const was = atNum(this.points, j)
			this.points[j] = was + clamp(was - atNum(this.old, j), -FASTEST, FASTEST) * keep + (push[j % 3] ?? 0)
			this.old[j] = was
		})
	}

	private stay(slack: number) {
		forRange(this.cut.cols, this.far.length, i => {
			const j = i * 3
			const row = Math.floor(i / this.cut.cols)
			const most = ((this.cut.stray + slack * 1.2) * row) / Number.decrement(this.cut.rows) + 0.02
			const x = atNum(this.points, j) - atNum(this.goal, j)
			const y = atNum(this.points, Number.increment(j)) - atNum(this.goal, Number.increment(j))
			const z = atNum(this.points, j + 2) - atNum(this.goal, j + 2)
			const far = x * x + y * y + z * z
			if (far <= most * most) return
			this.nudge(j, this.line.put(x, y, z), Number.decrement(most / Math.sqrt(far)))
		})
	}

	private pull() {
		forRange(0, this.from.length, l => {
			const i = atNum(this.from, l)
			const j = atNum(this.to, l)
			const way = this.way(this.line, i, j)
			const far = way.dot(way) + 1e-9
			const length = atNum(this.lengths, l)
			const f = ((far - length) / (far + length)) * atNum(this.holds, l)
			const near = f * atNum(this.shares, l)
			this.nudge(i, way, near)
			this.nudge(j, way, near - f)
		})
	}

	// Every point out of one capsule.
	private press(s: Capsule) {
		forRange(this.cut.cols, this.far.length, i => {
			const j = i * 3
			const a = atNum(this.points, j)
			const b = atNum(this.points, Number.increment(j))
			const c = atNum(this.points, j + 2)
			if ((a - s.middleX) ** 2 + (b - s.middleY) ** 2 + (c - s.middleZ) ** 2 > s.outer) return
			const u = clamp(((a - s.x) * s.dx + (b - s.y) * s.dy + (c - s.z) * s.dz) * s.share)
			const x = a - s.x - s.dx * u
			const y = b - s.y - s.dy * u
			const z = c - s.z - s.dz * u
			const near = x * x + y * y + z * z
			if (near >= s.radius * s.radius || near <= 1e-10) return
			this.nudge(j, this.line.put(x, y, z), Number.decrement(s.radius / Math.sqrt(near)))
		})
	}

	// On the ground he stands on it rubs.
	private land(rig: Rig, rub: number) {
		const floor = 0.015 + rig.ground
		forRange(this.cut.cols, this.far.length, i => {
			const j = i * 3
			this.ground(
				j,
				floor +
					rig.slope.x * (atNum(this.points, j) - rig.slope.atX) +
					rig.slope.z * (atNum(this.points, j + 2) - rig.slope.atZ),
				rub
			)
		})
	}

	// No point farther from where its column is held than the cloth is long.
	private shorten() {
		forRange(this.cut.cols, this.far.length, i => {
			const j = i * 3
			const t = (i % this.cut.cols) * 3
			const way = this.way(this.line, t, j)
			const far = way.dot(way)
			const most = atNum(this.far, i) * 1.04
			if (far > most * most) this.put(j, t, way.scale(most / Math.sqrt(far)))
		})
	}

	private put(j: number, t: number, way: Vec) {
		this.points[j] = atNum(this.points, t) + way.x
		this.points[Number.increment(j)] = atNum(this.points, Number.increment(t)) + way.y
		this.points[j + 2] = atNum(this.points, t + 2) + way.z
	}

	// The heavy hem hangs down even after the last touch.
	private hem(flat: number) {
		forRange(this.cut.cols, this.far.length, i => {
			const j = i * 3
			const t = (i % this.cut.cols) * 3
			const tilt = -flat * smaller(1, Math.floor(i / this.cut.cols) / 2)
			const way = this.way(this.line, t, j)
			const far = exactHypot(way.x, way.y, way.z)
			const low = tilt * far
			const over = low - way.y
			if (over >= 0 || far <= 0.02) return
			const wide = exactHypot(way.x, way.z)
			const share = Math.sqrt(larger(0, far * far - low * low)) / (wide > 0 ? wide : 1)
			this.put(j, t, way.put(way.x * share, low, way.z * share))
			this.old[Number.increment(j)] = atNum(this.old, Number.increment(j)) + over
		})
	}
}
