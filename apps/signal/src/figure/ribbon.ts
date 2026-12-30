// A band of ink from one piece of a body to another, or loose at its end. It has slack, stretches, thins and shrinks back.
import {Number, Option, Predicate} from 'effect'

import {Knots} from './knots.ts'
import type {Air} from './sheet.ts'

import type {Body} from '#rules/body.ts'
import {clamp, f32, f64, larger} from '#rules/math.ts'
import type {Rig} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

const KNOTS = 16
const LAST = 15
const LAST3 = 45
// Metres a knot may go in one picture.
const KNOT_STEP = 0.15
// The two waves that run down a band, as every knot has them.
const COS5 = Float32Array.from({length: KNOTS}, (_, i) => Math.cos((i / LAST) * 5))
const SIN5 = Float32Array.from({length: KNOTS}, (_, i) => Math.sin((i / LAST) * 5))
const COS7 = Float32Array.from({length: KNOTS}, (_, i) => Math.cos((i / LAST) * 7))
const SIN7 = Float32Array.from({length: KNOTS}, (_, i) => Math.sin((i / LAST) * 7))
const LOOSE_SCALE = Float32Array.from({length: KNOTS}, (_, i) => 0.6 + i / LAST)

// A bone's number, and a place in its own space.
export type Tie = {readonly bone: number; readonly x: number; readonly y: number; readonly z: number}

export type Band = {
	readonly from: Tie
	readonly length: number
	readonly name: string
	readonly phase: number
	readonly to: Option.Option<Tie>
	readonly width: number
}

function placeOf(rig: Rig, out: Vec, tie: Tie) {
	rig.bones[tie.bone]?.point(out, tie.x, tie.y, tie.z)
	return out
}

export class Ribbon extends Knots {
	readonly band: Band
	readonly width = new Float32Array(KNOTS)
	private first = true
	private readonly a = new Vec()
	private readonly b = new Vec()
	private readonly knot = new Vec()
	private last = 0
	private length: number
	private readonly shape: Float64Array
	private readonly tied: boolean

	constructor(band: Band) {
		super(KNOTS)
		this.band = band
		this.tied = Option.isSome(band.to)
		this.length = band.length
		this.shape = Float64Array.from({length: KNOTS}, (_, i) => {
			const s = i / LAST
			return this.tied
				? 0.55 + 0.45 * Math.sin(Math.PI * s) + 0.15 * Math.sin(s * 11 + band.phase)
				: (1 - s) ** 0.7 * (0.75 + 0.25 * Math.sin(s * 9 + band.phase))
		})
		const loop = {i: 0}
		while (loop.i < KNOTS) {
			this.width[loop.i] = band.width * f64(this.shape, loop.i)
			loop.i += 1
		}
	}

	step(body: Body, air: Air) {
		const rig: Rig = body.rig
		placeOf(rig, this.a, this.band.from)
		const to = Option.getOrUndefined(this.band.to)
		if (Predicate.isNotUndefined(to)) placeOf(rig, this.b, to)
		if (this.first) this.begin()
		if (this.tied) {
			const span = Math.hypot(this.a.x - this.b.x, this.a.y - this.b.y, this.a.z - this.b.z)
			const want = larger(this.band.length, span * 1.06)
			this.length += (want - this.length) * (1 - Math.exp(-air.dt * (want > this.length ? 40 : 7)))
		}
		this.drift(air)
		if (this.tied) {
			this.points[LAST3] = this.b.x
			this.points[Number.increment(LAST3)] = this.b.y
			this.points[LAST3 + 2] = this.b.z
		}
		this.stretch(air, body)
		if (air.doze > 0) this.doze(air.doze, 3, (this.tied ? LAST : KNOTS) * 3)
		if (this.tied) {
			const wide = this.band.width * clamp(this.band.length / this.length, 0.35, 1.1)
			const loop = {i: 0}
			while (loop.i < KNOTS) {
				this.width[loop.i] = wide * f64(this.shape, loop.i)
				loop.i += 1
			}
		}
	}

	private begin() {
		this.first = false
		const dx = this.b.x - this.a.x
		const dy = this.b.y - this.a.y
		const dz = this.b.z - this.a.z
		const loop = {i: 0}
		while (loop.i < KNOTS) {
			const share = loop.i / LAST
			const j = loop.i * 3
			if (this.tied) {
				this.points[j] = this.a.x + dx * share
				this.points[Number.increment(j)] = this.a.y + dy * share
				this.points[j + 2] = this.a.z + dz * share
			} else {
				this.points[j] = this.a.x
				this.points[Number.increment(j)] = this.a.y - this.band.length * share
				this.points[j + 2] = this.a.z
			}
			loop.i += 1
		}
		this.old.set(this.points)
	}

	private drift(air: Air) {
		const keep = (Math.exp(-(3.2 + air.slack * 5) * air.dt) * air.dt) / (this.last > 0 ? this.last : air.dt)
		this.last = air.dt
		const square = air.dt * air.dt
		const live = square * (1 - air.slack)
		const fall = (3.2 + 6.6 * air.slack) * square
		const slow = air.time * 3.1 + this.band.phase
		const quick = air.time * 2.3 + this.band.phase * 2
		const flutter = live * Math.abs(air.wind.x)
		const s1 = Math.sin(slow) * flutter
		const c1 = Math.cos(slow) * flutter
		const s2 = Math.sin(quick) * flutter
		const c2 = Math.cos(quick) * flutter
		const wx = air.wind.x * 1.5 * live
		const wy = air.wind.y * 1.5 * live - fall
		const wz = air.wind.z * 1.5 * live
		const loop = {i: 1}
		while (loop.i < KNOTS) {
			const sway = (s1 * f32(COS7, loop.i) + c1 * f32(SIN7, loop.i)) * (this.tied ? 1 : f32(LOOSE_SCALE, loop.i))
			const lift = c2 * f32(COS5, loop.i) - s2 * f32(SIN5, loop.i)
			const j = loop.i * 3
			this.moveKnot(j, keep, sway + wx)
			this.moveKnot(Number.increment(j), keep, lift + wy)
			this.moveKnot(j + 2, keep, sway * 0.6 + wz)
			loop.i += 1
		}
	}

	private moveKnot(j: number, keep: number, push: number) {
		const was = f32(this.points, j)
		this.points[j] = was + clamp(was - f32(this.old, j), -KNOT_STEP, KNOT_STEP) * keep + push
		this.old[j] = was
	}

	// From end to end, every knot as far from the one before as the band is long.
	private stretch(air: Air, body: Body) {
		const piece = this.length / LAST
		const square = piece * piece
		const rounds = air.dt > 0.012 ? 8 : 6
		const outer = {round: 0}
		while (outer.round < rounds) {
			this.relaxRound(square, outer.round % 2 === 1 ? 1 : 0.8)
			outer.round += 1
		}
		this.pinStart()
		const rub = air.slack * 0.9
		const floor = {l: 3}
		while (floor.l <= LAST3) {
			this.rest(floor.l, body, rub)
			floor.l += 3
		}
	}

	// On the ground he stands on, and on the hill where it comes up over that. A link the hill would tear hangs from the
	// knot before.
	private rest(j: number, body: Body, rub: number) {
		const low = this.beneath(j, body)
		if (f32(this.points, Number.increment(j)) >= low) return
		this.clampGround(j, low, rub)
		if (this.tied) return
		const link = (this.length / LAST) * 1.04
		const up = low - f32(this.points, j - 2)
		const x = this.knot.x - f32(this.points, j - 3)
		const z = this.knot.z - f32(this.points, Number.decrement(j))
		if (x * x + up * up + z * z <= link * link) return
		this.points[j] = f32(this.points, j - 3)
		this.points[j + 2] = f32(this.points, Number.decrement(j))
		this.points[Number.increment(j)] = larger(f32(this.points, j - 2) - link, this.beneath(j, body))
	}

	private beneath(j: number, body: Body) {
		this.lay(j)
		return larger(body.rig.low(this.knot), body.land.ground(this.knot.x, this.knot.z)) + 0.02
	}

	private lay(j: number) {
		this.knot.put(f32(this.points, j), 0, f32(this.points, j + 2))
	}

	private pinStart() {
		this.points[0] = this.a.x
		this.points[1] = this.a.y
		this.points[2] = this.a.z
	}

	private relaxRound(square: number, share: number) {
		this.pinStart()
		const inner = {l: 3}
		while (inner.l <= LAST3) {
			this.pullLink(inner.l - 3, inner.l, square, share, inner.l > 3 ? 0.5 : 0, !this.tied || inner.l < LAST3 ? 1 : 0)
			inner.l += 3
		}
	}
}
