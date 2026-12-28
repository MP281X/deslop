// The rope from a hand to its hook: a straight line of ink, lit in its owner's colour; let go, it runs back into the hand.
import {Array, Function, Number, Option, Predicate} from 'effect'

import type {Lens} from './lens.ts'

import {channels, dyesOf} from '#figure/dyes.ts'
import type {Body} from '#rules/body.ts'
import {forRange, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const PER = 8
// Corners of all ropes.
const MOST = 640
// Seconds in which it is back in the hand.
const BACK = 0.14
// The rope of who has no colour.
const BONE = [0.96, 0.9, 0.8] as const
const LINE = [0, 0.25, 0.5, 0.75, 1] as const
const CLAW = [0, 0.33, 0.66, 1] as const
// The way round each of the three claws points.
const CLAWS = [0.6, 2.7, 4.8] as const

export class Cord {
	readonly end = new Vec()
	readonly hand = new Vec()
	// 1 while it is out, then down to 0.
	live = 0

	// `by` is how far he is shown from where his body is.
	step(body: Body, by: Vec, dt: number) {
		const [left] = body.rig.arms
		left.hand.point(this.hand, 0, -0.07, 0.01).add(by)
		if (body.act.hauls) {
			this.live = 1
			this.end.between(this.hand, body.hook.at, larger(body.hook.tip, 0.35))
		} else if (this.live > 0) {
			this.live = larger(0, this.live - dt / BACK)
			this.end.between(this.end, this.hand, smaller(1, dt * 16))
		}
	}
}

// Bands of ink that always face the eye.
export class CordStrokes {
	count = 0
	readonly data = new Float32Array(PER * MOST)
	private readonly eye = new Vec()
	private readonly across = new Vec()
	private readonly along = new Vec()
	private grain = 0
	private lit: readonly number[] = BONE

	begin(lens: Lens, eye: Vec) {
		this.count = 0
		this.grain = lens.grain
		this.eye.set(eye)
	}

	add(cord: Cord, colour: number) {
		if (cord.live === 0) return
		this.dip(colour)
		this.band(
			Array.map(LINE, share => new Vec().between(cord.hand, cord.end, share)),
			Function.constant(0.014)
		)
		if (cord.live > 0.3) this.claws(cord)
	}

	// Whose ropes and rings come next.
	dip(colour: number) {
		this.lit = Option.match(dyesOf(colour), {onNone: Function.constant(BONE), onSome: dyes => channels(dyes.main)})
	}

	private claws(cord: Cord) {
		const way = new Vec().difference(cord.end, cord.hand).unit()
		const flat = Math.hypot(way.x, way.z)
		const r = flat === 0 ? 1 : flat
		for (const turn of CLAWS) {
			const c = Math.cos(turn)
			const s = Math.sin(turn)
			const out = new Vec((-way.z / r) * c - way.x * way.y * s, s * r, (way.x / r) * c - way.z * way.y * s)
			this.band(
				Array.map(CLAW, share =>
					new Vec().sum(cord.end, way, (0.16 - 0.3 * share) * 0.9).add(out, 0.17 * Math.sin(share * 2.2))
				),
				share => 0.026 * (1 - share * 0.7)
			)
		}
	}

	// The chalk sits on the landing point, including when a lip hides it.
	ring(to: Vec, at: number, options: {readonly foe: boolean; readonly still: boolean}) {
		const k = options.still ? 0 : Math.floor(at / 250) % 2
		const centre = new Vec(to.x, to.y + 0.03, to.z)
		const x = centre.x - this.eye.x
		const y = centre.y - this.eye.y
		const z = centre.z - this.eye.z
		const flat = Math.hypot(x, z)
		const across = flat === 0 ? 1 : flat
		const d = Math.hypot(across, y) * this.grain
		const fx = x / across
		const fz = z / across
		const radius = larger(0.34, 15 * d)
		const tip = options.foe ? 0 : larger(0, Math.asin(0.34) - Math.atan2(-y, across))
		const run = Math.cos(tip) * radius
		const up = Math.sin(tip) * radius
		const points = Array.makeBy(31, i => {
			const angle = k * 2.3 + (i / 30) * 2 * Math.PI * 1.03
			const rough = 1 + 0.07 * Math.sin(angle * 2 + k * 2) + 0.035 * Math.sin(Number.increment(angle * 5) + k)
			const u = Math.sin(angle) * rough * radius
			const v = Math.cos(angle) * rough
			return new Vec(centre.x - fz * u + fx * v * run, centre.y + v * up, centre.z + fx * u + fz * v * run)
		})
		const layer = options.foe ? 3 : 2
		this.band(points, Function.constant(d * 3.1), [0.05, 0.035, 0.07, layer])
		this.band(points, t => d * (1.35 + 0.5 * Math.sin(t * 17 + k * 3) + 0.25 * Math.sin(t * 41)), [...this.lit, layer])
		return new Vec(centre.x + fx * run, centre.y + up, centre.z + fz * run)
	}
	private band(points: readonly Vec[], half: (share: number) => number, colour: readonly number[] = [...this.lit, 1]) {
		if (this.count + points.length * 2 + 2 > MOST) return
		const joins = this.count > 0
		if (joins) this.repeat()
		forRange(0, points.length, nth => {
			const at = points[nth]
			const before = points[larger(0, Number.decrement(nth))]
			const after = points[smaller(Number.decrement(points.length), Number.increment(nth))]
			if (Predicate.isUndefined(at) || Predicate.isUndefined(before) || Predicate.isUndefined(after)) return
			this.along.difference(this.eye, at)
			const wide = larger(half(nth / Number.decrement(points.length)), this.along.length() * this.grain * 1.1)
			this.across.difference(after, before).cross(this.across, this.along).unit().scale(wide)
			this.corner(at, -1, colour)
			if (nth === 0 && joins) this.corner(at, -1, colour)
			this.corner(at, 1, colour)
		})
	}

	private corner(at: Vec, side: number, colour: readonly number[]) {
		this.data.set(
			[at.x + this.across.x * side, at.y + this.across.y * side, at.z + this.across.z * side, side, ...colour],
			this.count * PER
		)
		this.count = Number.increment(this.count)
	}

	// Two bands in one strip.
	private repeat() {
		this.data.copyWithin(this.count * PER, Number.decrement(this.count) * PER, this.count * PER)
		this.count = Number.increment(this.count)
	}
}
