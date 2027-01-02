// A band of ink from one piece of a body to another, or loose at its end. It has slack, stretches, thins and shrinks back.
import {Array, Number, Option} from 'effect'

import {Knots} from './knots.ts'
import {KNOTS} from './pose.ts'
import type {Air, Sheet} from './sheet.ts'

import type {Body} from '#rules/body.ts'
import {clamp, f32, f64, forRange, larger} from '#rules/math.ts'
import type {Rig} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

const LAST = 15
// How firmly each round pulls: every second one all the way.
const HOLDS = [0.8, 1, 0.8, 1, 0.8, 1, 0.8, 1] as const
// Metres a knot may go in one picture.
const KNOT_STEP = 0.15
// Metres a second, each second, by which a loose end falls behind who wears it.
const BEHIND = 2.5
// As if this much wind always went round a loose end: in still air it would hang like a stick.
const STIR = 3
// The two waves that run down a band, as every knot has them.
const COS5 = Float32Array.from({length: KNOTS}, (_, i) => Math.cos((i / LAST) * 5))
const SIN5 = Float32Array.from({length: KNOTS}, (_, i) => Math.sin((i / LAST) * 5))
const COS7 = Float32Array.from({length: KNOTS}, (_, i) => Math.cos((i / LAST) * 7))
const SIN7 = Float32Array.from({length: KNOTS}, (_, i) => Math.sin((i / LAST) * 7))
const LINKS = Array.range(1, LAST)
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

// A cloth and the side of it a ribbon keeps to: 1 is outside, -1 under it.
export type Shy = {readonly cloth: Sheet; readonly side: number}

function placeOf(rig: Rig, out: Vec, tie: Tie) {
	rig.bones[tie.bone]?.point(out, tie.x, tie.y, tie.z)
	return out
}

export class Ribbon extends Knots {
	readonly band: Band
	private readonly out: Float32Array
	private first = true
	private readonly a = new Vec()
	private readonly b = new Vec()
	private readonly knot = new Vec()
	private readonly push = new Vec()
	private length: number
	// The point of each cloth every knot is next to.
	private readonly near = new Int32Array(KNOTS * 2)
	private readonly shape: Float64Array
	private readonly tied: boolean

	// Its widths go straight to the pose; where it hangs is drawn a little off.
	constructor(band: Band, out: Float32Array) {
		super(KNOTS)
		this.band = band
		this.out = out
		this.tied = Option.isSome(band.to)
		this.length = band.length
		this.shape = Float64Array.from({length: KNOTS}, (_, i) => {
			const s = i / LAST
			return this.tied
				? 0.55 + 0.45 * Math.sin(Math.PI * s) + 0.15 * Math.sin(s * 11 + band.phase)
				: (1 - s) ** 0.7 * (0.75 + 0.25 * Math.sin(s * 9 + band.phase))
		})
		this.widen(band.width)
	}

	step(body: Body, air: Air, cloths: readonly Shy[]) {
		placeOf(body.rig, this.a, this.band.from)
		Option.map(this.band.to, to => placeOf(body.rig, this.b, to))
		if (this.first) this.begin()
		if (this.tied) {
			const span = Math.hypot(this.a.x - this.b.x, this.a.y - this.b.y, this.a.z - this.b.z)
			const want = larger(this.band.length, span * 1.06)
			this.length += (want - this.length) * (1 - Math.exp(-air.dt * (want > this.length ? 40 : 7)))
		}
		this.drift(air, body.yaw)
		if (this.tied) this.pin(LAST * 3, this.b)
		this.stretch(air, body, cloths)
		if (air.doze > 0) this.doze(air.doze, 3, (this.tied ? LAST : KNOTS) * 3)
		if (!this.tied) return
		this.widen(this.band.width * clamp(this.band.length / this.length, 0.35, 1.1))
	}

	private widen(width: number) {
		forRange(0, KNOTS, i => {
			this.out[i * 4 + 3] = width * f64(this.shape, i)
		})
	}

	private pin(j: number, at: Vec) {
		this.points[j] = at.x
		this.points[Number.increment(j)] = at.y
		this.points[j + 2] = at.z
	}

	private begin() {
		this.first = false
		const dx = this.tied ? this.b.x - this.a.x : 0
		const dy = this.tied ? this.b.y - this.a.y : -this.band.length
		const dz = this.tied ? this.b.z - this.a.z : 0
		forRange(0, KNOTS, i => {
			const share = i / LAST
			this.pin(i * 3, this.knot.put(this.a.x + dx * share, this.a.y + dy * share, this.a.z + dz * share))
		})
		this.old.set(this.points)
	}

	private drift(air: Air, yaw: number) {
		const keep = this.keeps(3.2, air)
		const square = air.dt * air.dt
		const live = square * (1 - air.slack)
		// What is loose drifts like ink in water; what holds two pieces together hangs between them.
		const fall = ((this.tied ? 3.2 : 0.9) + 6.6 * air.slack) * square
		const slow = air.time * 3.1 + this.band.phase
		const quick = air.time * 2.3 + this.band.phase * 2
		const flutter = live * (Math.abs(air.wind.x) + (this.tied ? 0 : STIR))
		const s1 = Math.sin(slow) * flutter
		const c1 = Math.cos(slow) * flutter
		const s2 = Math.sin(quick) * flutter
		const c2 = Math.cos(quick) * flutter
		const behind = this.tied ? 0 : BEHIND * live
		const wx = air.wind.x * 1.5 * live - Math.sin(yaw) * behind
		const wy = air.wind.y * 1.5 * live - fall
		const wz = air.wind.z * 1.5 * live - Math.cos(yaw) * behind
		for (const i of LINKS) {
			const sway = (s1 * f32(COS7, i) + c1 * f32(SIN7, i)) * (this.tied ? 1 : f32(LOOSE_SCALE, i))
			const lift = c2 * f32(COS5, i) - s2 * f32(SIN5, i)
			this.goOn(i * 3, keep, sway + wx, KNOT_STEP)
			this.goOn(Number.increment(i * 3), keep, lift + wy, KNOT_STEP)
			this.goOn(i * 3 + 2, keep, sway * 0.6 + wz, KNOT_STEP)
		}
	}

	// From end to end, every knot as far from the one before as the band is long.
	private stretch(air: Air, body: Body, cloths: readonly Shy[]) {
		const piece = this.length / LAST
		for (const hold of air.dt > 0.012 ? HOLDS : Array.take(HOLDS, 6)) this.pull(piece * piece, hold)
		if (!this.tied) {
			this.part(cloths)
			this.pull(piece * piece, 1)
			this.part(cloths)
		}
		this.pin(0, this.a)
		for (const i of LINKS) this.rest(i * 3, body, air.slack * 0.9)
	}

	private pull(restSq: number, hold: number) {
		this.pin(0, this.a)
		for (const i of LINKS) this.draw(i, restSq, hold)
	}

	// No knot goes through a cloth, nor gains any speed from it.
	private part(cloths: readonly Shy[]) {
		Array.forEach(cloths, (shy, nth) => {
			for (const i of LINKS) {
				const j = i * 3
				const at = nth * KNOTS + i
				this.knot.put(f32(this.points, j), f32(this.points, Number.increment(j)), f32(this.points, j + 2))
				this.near[at] = shy.cloth.nearest(this.knot, this.near[at] ?? 0, this.near[Number.decrement(at)] ?? 0)
				shy.cloth.part(this.push, this.knot, this.near[at], shy.side)
				this.haul(j, this.push.x, this.push.y, this.push.z)
			}
		})
	}

	// A knot and the one before go to each other; what is tied stays.
	private draw(i: number, restSq: number, hold: number) {
		const strain = this.strain(i * 3 - 3, i * 3, restSq) * hold
		const first = i > 1 ? strain * 0.5 : 0
		this.close(i * 3 - 3, i * 3, first, this.tied && i === LAST ? 0 : first - strain)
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
		this.knot.put(f32(this.points, j), 0, f32(this.points, j + 2))
		const low = body.rig.low(this.knot)
		const hill = body.land.ground(this.knot.x, this.knot.z)
		// What stands higher than its tie is a face beside him, not a floor.
		return (hill > this.a.y ? low : larger(low, hill)) + 0.02
	}
}
