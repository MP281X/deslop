// The rope from a hand to its hook: a straight line of ink, lit in its owner's colour; let go, it runs back into the hand.
import {Array, Function, Number, Option, Predicate} from 'effect'

import type {Lens} from './lens.ts'

import {channels, dyesOf} from '#figure/dyes.ts'
import type {Fighter} from '#rules/fighter.ts'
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
	step(body: Fighter, by: Vec, dt: number, anchor: Option.Option<Vec> = Option.none()) {
		const [left] = body.rig.arms
		left.hand.point(this.hand, 0, -0.07, 0.01).add(by)
		if (body.hook.taut) {
			this.live = 1
			this.end.between(
				this.hand,
				Option.getOrElse(anchor, () => body.hook.at),
				larger(body.hook.tip, 0.35)
			)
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
		this.lit = Option.match(dyesOf(colour), {onNone: Function.constant(BONE), onSome: dyes => channels(dyes.main)})
		this.band(
			Array.map(LINE, share => new Vec().between(cord.hand, cord.end, share)),
			Function.constant(0.014)
		)
		if (cord.live > 0.3) this.claws(cord)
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

	private band(points: readonly Vec[], half: (share: number) => number) {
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
			this.corner(at, -1)
			if (nth === 0 && joins) this.corner(at, -1)
			this.corner(at, 1)
		})
	}

	private corner(at: Vec, side: number) {
		this.data.set(
			[at.x + this.across.x * side, at.y + this.across.y * side, at.z + this.across.z * side, side, ...this.lit, 1],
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
