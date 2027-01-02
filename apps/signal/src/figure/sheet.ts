// A cloth that hangs from one bone: points that remember where they were, held to each other by links.
import {Array, Number, Predicate} from 'effect'

import {Knots, writeRotation} from './knots.ts'

import {clamp, f32, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Rig} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

// Metres a point may go in one picture.
const FASTEST = 0.12
const PASSES = [0, 1, 2, 3] as const
// Metres by which a ribbon stays off a cloth, and from where on it feels it.
const GAP = 0.045
const REACH = 0.22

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
	private first = true
	protected readonly goal: Float32Array
	private readonly goalPinned: Float32Array
	// The links as five rows of numbers: both ends, length squared, hold, and the first end's share of the way.
	protected readonly from: Int32Array
	private readonly holds: Float32Array
	protected lengths: Float32Array
	private readonly shares: Float32Array
	protected readonly to: Int32Array
	protected readonly rest: Float32Array
	private readonly rot = new Float32Array(12)
	private readonly across = new Vec()
	private readonly along = new Vec()
	// Precomputed per-point tables to keep division and modulo out of inner loops.
	private readonly rowShare: Float32Array
	private readonly tiltShare: Float32Array
	private readonly topOf: Int32Array
	// Every point below the row that is held, every link, those across, and where each point's numbers start.
	private readonly loose: readonly number[]
	private readonly nths: readonly number[]
	private readonly weft: readonly number[]
	private readonly starts: readonly number[]
	// Metres a point may be from the one above it.
	protected readonly maxFar: Float32Array

	constructor(cut: Cut) {
		super(cut.cols * cut.rows)
		this.cut = cut
		this.rest = Float32Array.from(cut.rest, (value, index) => value - (cut.joint[index % 3] ?? 0))
		this.goal = new Float32Array(this.rest.length)
		this.goalPinned = this.goal.subarray(0, cut.cols * 3)
		this.rowShare = new Float32Array(this.count)
		this.tiltShare = new Float32Array(this.count)
		this.topOf = new Int32Array(this.count)
		this.maxFar = new Float32Array(this.count)
		const lastRow = Number.decrement(cut.rows)
		forRange(cut.cols, this.count, i => {
			const row = Math.floor(i / cut.cols)
			this.rowShare[i] = row / lastRow
			this.tiltShare[i] = smaller(1, row / 2)
			this.topOf[i] = (i % cut.cols) * 3
			this.maxFar[i] = this.between(i, i - cut.cols) * 1.04
		})
		const pattern = patterns.get(cut) ?? this.pattern(cut)
		this.from = pattern.from
		this.to = pattern.to
		this.holds = pattern.holds
		this.shares = pattern.shares
		this.lengths = pattern.lengths
		this.loose = Array.range(cut.cols, Number.decrement(this.count))
		this.starts = Array.makeBy(this.count, i => i * 3)
		this.nths = Array.range(0, Number.decrement(this.from.length))
		this.weft = Array.range(cut.cols * lastRow, Number.decrement(this.from.length - cut.cols * (cut.rows - 2)))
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
		for (const i of this.loose) {
			const j = i * 3
			const share = f32(this.rowShare, i)
			this.old[j] = f32(this.old, j) + x * share
			this.old[Number.increment(j)] = f32(this.old, Number.increment(j)) - y * share
			this.old[j + 2] = f32(this.old, j + 2) + z * share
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
			this.lie(capsules)
			this.land(rig, 0)
		}
		for (const _ of PASSES) {
			this.land(rig, 0)
			this.gather()
			this.shorten()
		}
		if (air.doze > 0) this.doze(air.doze, this.cut.cols * 3, this.points.length)
	}

	private lie(capsules: readonly Capsule[]) {
		for (const hit of this.cut.hits) {
			const capsule = capsules[hit]
			if (Predicate.isNotUndefined(capsule)) this.press(capsule)
		}
	}

	// How far a place beside that point has to go to be on its side of the cloth: 1 is outside, -1 under it.
	part(out: Vec, at: Vec, near: number, side: number) {
		out.put(0, 0, 0)
		if (this.awaySq(at, near) > REACH * REACH) return
		this.edge(this.across, this.beside(near, -1), this.beside(near, 1))
		this.edge(this.along, near + this.cut.cols < this.count ? near + this.cut.cols : near, near - this.cut.cols)
		out.cross(this.across, this.along)
		const far = larger(out.length(), 1e-6)
		const j = near * 3
		const off =
			((at.x - f32(this.points, j)) * out.x +
				(at.y - f32(this.points, Number.increment(j))) * out.y +
				(at.z - f32(this.points, j + 2)) * out.z) /
			far
		out.scale((side * larger(0, GAP - side * off)) / far)
	}

	// The loose point a place is next to, found by walking there over the cloth from the nearer of two.
	nearest(at: Vec, one: number, other: number): number {
		const here = this.nearer(at, larger(this.cut.cols, one), larger(this.cut.cols, other))
		const row = this.nearer(at, this.nearer(at, here, this.beside(here, -1)), this.beside(here, 1))
		const up = this.nearer(at, row, larger(this.cut.cols, here - this.cut.cols))
		const next = this.nearer(at, up, smaller(Number.decrement(this.count), here + this.cut.cols))
		return next === here ? here : this.nearest(at, next, next)
	}

	private nearer(at: Vec, a: number, b: number) {
		return this.awaySq(at, b) < this.awaySq(at, a) ? b : a
	}

	// The one that many columns on, round a closed cloth.
	private beside(i: number, step: number) {
		const col = i % this.cut.cols
		return i - col + ((col + step + this.cut.cols) % this.cut.cols)
	}

	private awaySq(at: Vec, i: number) {
		const x = f32(this.points, i * 3) - at.x
		const y = f32(this.points, Number.increment(i * 3)) - at.y
		const z = f32(this.points, i * 3 + 2) - at.z
		return x * x + y * y + z * z
	}

	private edge(out: Vec, from: number, to: number) {
		const i = from * 3
		const j = to * 3
		out.put(
			f32(this.points, j) - f32(this.points, i),
			f32(this.points, Number.increment(j)) - f32(this.points, Number.increment(i)),
			f32(this.points, j + 2) - f32(this.points, i + 2)
		)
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
		for (const j of this.starts) {
			const u = f32(this.rest, j)
			const v = f32(this.rest, Number.increment(j))
			const t = f32(this.rest, j + 2)
			this.goal[j] = f32(this.rot, 0) * u + f32(this.rot, 1) * v + f32(this.rot, 2) * t + bone.at.x
			this.goal[Number.increment(j)] = f32(this.rot, 4) * u + f32(this.rot, 5) * v + f32(this.rot, 6) * t + bone.at.y
			this.goal[j + 2] = f32(this.rot, 8) * u + f32(this.rot, 9) * v + f32(this.rot, 10) * t + bone.at.z
		}
	}

	protected drift(air: Air) {
		const keep = this.keeps(this.cut.drag, air)
		const square = air.dt * air.dt
		const x = air.wind.x * square
		const y = (air.wind.y - 9.81) * square
		const z = air.wind.z * square
		for (const i of this.loose) {
			this.goOn(i * 3, keep, x, FASTEST)
			this.goOn(Number.increment(i * 3), keep, y, FASTEST)
			this.goOn(i * 3 + 2, keep, z, FASTEST)
		}
	}

	private stay(slack: number) {
		const span = this.cut.stray + slack * 1.2
		for (const i of this.loose) {
			const j = i * 3
			const most = span * f32(this.rowShare, i) + 0.02
			const x = f32(this.points, j) - f32(this.goal, j)
			const y = f32(this.points, Number.increment(j)) - f32(this.goal, Number.increment(j))
			const z = f32(this.points, j + 2) - f32(this.goal, j + 2)
			const far = x * x + y * y + z * z
			if (far > most * most) {
				const share = Number.decrement(most / Math.sqrt(far))
				this.nudge(j, x * share, y * share, z * share)
			}
		}
	}

	private pull() {
		for (const l of this.nths) {
			const i = this.from[l] ?? 0
			const j = this.to[l] ?? 0
			const strain = this.strain(i, j, f32(this.lengths, l)) * f32(this.holds, l)
			const first = strain * f32(this.shares, l)
			this.close(i, j, first, first - strain)
		}
	}

	// Every point out of one capsule.
	private press(s: Capsule) {
		for (const i of this.loose) {
			const j = i * 3
			const x = f32(this.points, j) - s.middleX
			const y = f32(this.points, Number.increment(j)) - s.middleY
			const z = f32(this.points, j + 2) - s.middleZ
			if (x * x + y * y + z * z <= s.outer) this.leave(s, j)
		}
	}

	private leave(s: Capsule, j: number) {
		const a = f32(this.points, j) - s.x
		const b = f32(this.points, Number.increment(j)) - s.y
		const c = f32(this.points, j + 2) - s.z
		const u = clamp((a * s.dx + b * s.dy + c * s.dz) * s.share)
		const x = a - s.dx * u
		const y = b - s.dy * u
		const z = c - s.dz * u
		const near = x * x + y * y + z * z
		if (near >= s.radiusSq || near <= 1e-10) return
		const share = Number.decrement(s.radius / Math.sqrt(near))
		this.nudge(j, x * share, y * share, z * share)
	}

	// On the ground he stands on it rubs.
	private land(rig: Rig, rub: number) {
		const floor = 0.015 / rig.normal.y + rig.ground
		for (const i of this.loose) {
			const j = i * 3
			const low =
				floor +
				rig.slope.x * (f32(this.points, j) - rig.slope.atX) +
				rig.slope.z * (f32(this.points, j + 2) - rig.slope.atZ)
			this.clampGround(j, low, rub)
		}
	}

	// A capsule can spread neighbouring columns apart. Gather the weft
	// before drawing the vertical links taut, leaving compressed folds alone.
	private gather() {
		for (const l of this.weft) {
			const i = this.from[l] ?? 0
			const j = this.to[l] ?? 0
			const share = (f32(this.lengths, l) * 1.04 ** 2) / this.gapSq(i, j)
			if (share < 1) {
				const k = (1 - Math.sqrt(share)) / 2
				this.toward(i, j, k)
				// The gap is that much smaller by now.
				this.toward(j, i, k / (1 - k))
			}
		}
	}

	// Starting at the fixed seam, limit each link, not just the distance
	// to the seam: a fold above the knee cannot pay for a stretched hem.
	private shorten() {
		for (const i of this.loose) {
			const j = i * 3
			const above = j - this.cut.cols * 3
			const k = 1 - f32(this.maxFar, i) / Math.sqrt(this.gapSq(j, above))
			if (k > 0) this.toward(j, above, k)
		}
	}

	// The heavy hem hangs down even after the last touch.
	private hem(flat: number) {
		for (const i of this.loose) {
			const j = i * 3
			const top = this.topOf[i] ?? 0
			const x = f32(this.points, j) - f32(this.points, top)
			const y = f32(this.points, Number.increment(j)) - f32(this.points, Number.increment(top))
			const z = f32(this.points, j + 2) - f32(this.points, top + 2)
			const farSq = x * x + y * y + z * z
			const far = Math.sqrt(farSq)
			const low = -flat * f32(this.tiltShare, i) * far
			if (y > low && far > 0.02) {
				const wide = Math.hypot(x, z)
				const share = Math.sqrt(larger(0, farSq - low * low)) / (wide > 0 ? wide : 1)
				this.points[j] = f32(this.points, top) + x * share
				this.points[Number.increment(j)] = f32(this.points, Number.increment(top)) + low
				this.points[j + 2] = f32(this.points, top + 2) + z * share
				this.old[Number.increment(j)] = f32(this.old, Number.increment(j)) + (low - y)
			}
		}
	}
}
