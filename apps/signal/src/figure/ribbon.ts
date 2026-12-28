// A band of ink from one piece of a body to another, or loose at its end. It has slack, stretches, thins and shrinks back.
import {Array, Number, Option} from 'effect'

import {Knots} from './knots.ts'
import type {Air} from './sheet.ts'

import {exactCos, exactExp, exactHypot, exactPow, exactSin} from '#rules/exact.ts'
import {atNum, clamp, forRange, larger} from '#rules/math.ts'
import type {Rig} from '#rules/skeleton.ts'
import {Vec} from '#rules/vector.ts'

const KNOTS = 16
const LAST = 15
// Metres a knot may go in one picture.
export const KNOT_STEP = 0.15
// The two waves that run down a band, as every knot has them.
const WAVES = Array.makeBy(KNOTS, i => ({
	cos5: exactCos((i / LAST) * 5),
	cos7: exactCos((i / LAST) * 7),
	sin5: exactSin((i / LAST) * 5),
	sin7: exactSin((i / LAST) * 7)
}))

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
	private last = 0
	private length: number
	private readonly line = new Vec()
	private readonly shape: Float64Array

	constructor(band: Band) {
		super(KNOTS)
		this.band = band
		this.length = band.length
		this.shape = Float64Array.from({length: KNOTS}, (_, i) => {
			const s = i / LAST
			return Option.isSome(band.to)
				? 0.55 + 0.45 * exactSin(Math.PI * s) + 0.15 * exactSin(s * 11 + band.phase)
				: exactPow(1 - s, 0.7) * (0.75 + 0.25 * exactSin(s * 9 + band.phase))
		})
	}

	private get tied() {
		return Option.isSome(this.band.to)
	}

	step(rig: Rig, air: Air) {
		placeOf(rig, this.a, this.band.from)
		Option.map(this.band.to, tie => placeOf(rig, this.b, tie))
		if (this.first) this.begin()
		const span = this.tied ? exactHypot(this.a.x - this.b.x, this.a.y - this.b.y, this.a.z - this.b.z) : 0
		const want = this.tied ? larger(this.band.length, span * 1.06) : this.band.length
		this.length += (want - this.length) * (1 - exactExp(-air.dt * (want > this.length ? 40 : 7)))
		this.drift(air)
		if (this.tied) this.points.set([this.b.x, this.b.y, this.b.z], LAST * 3)
		this.stretch(air, rig.ground + 0.02)
		if (air.doze > 0) this.doze(air.doze, 3, (this.tied ? LAST : KNOTS) * 3)
		const wide = this.band.width * clamp(this.band.length / this.length, 0.35, 1.1)
		forRange(0, KNOTS, i => {
			this.width[i] = wide * atNum(this.shape, i)
		})
	}

	private begin() {
		this.first = false
		forRange(0, KNOTS, i => {
			const share = i / LAST
			this.points.set(
				this.tied
					? [
							this.a.x + ((this.b.x - this.a.x) * i) / LAST,
							this.a.y + ((this.b.y - this.a.y) * i) / LAST,
							this.a.z + ((this.b.z - this.a.z) * i) / LAST
						]
					: [this.a.x, this.a.y - this.band.length * share, this.a.z],
				i * 3
			)
		})
		this.old.set(this.points)
	}

	private drift(air: Air) {
		const keep = (exactExp(-(3.2 + air.slack * 5) * air.dt) * air.dt) / (this.last > 0 ? this.last : air.dt)
		this.last = air.dt
		const square = air.dt * air.dt
		const live = square * (1 - air.slack)
		const fall = (3.2 + 6.6 * air.slack) * square
		const slow = air.time * 3.1 + this.band.phase
		const quick = air.time * 2.3 + this.band.phase * 2
		const s1 = exactSin(slow) * 5 * live
		const c1 = exactCos(slow) * 5 * live
		const s2 = exactSin(quick) * 4 * live
		const c2 = exactCos(quick) * 4 * live
		forRange(1, KNOTS, i => {
			const sway = (s1 * (WAVES[i]?.cos7 ?? 0) + c1 * (WAVES[i]?.sin7 ?? 0)) * (this.tied ? 1 : 0.6 + i / LAST)
			const lift = c2 * (WAVES[i]?.cos5 ?? 0) - s2 * (WAVES[i]?.sin5 ?? 0)
			this.go(i * 3, keep, sway + air.wind.x * 1.5 * live)
			this.go(Number.increment(i * 3), keep, lift - fall + air.wind.y * 1.5 * live)
			this.go(i * 3 + 2, keep, sway * 0.6 + air.wind.z * 1.5 * live)
		})
	}

	private go(j: number, keep: number, push: number) {
		const was = atNum(this.points, j)
		this.points[j] = was + clamp(was - atNum(this.old, j), -KNOT_STEP, KNOT_STEP) * keep + push
		this.old[j] = was
	}

	// From end to end, every knot as far from the one before as the band is long.
	private stretch(air: Air, low: number) {
		const piece = this.length / LAST
		forRange(0, air.dt > 0.012 ? 8 : 6, round => {
			this.points.set([this.a.x, this.a.y, this.a.z])
			forRange(1, KNOTS, i => {
				this.draw(i * 3, piece * piece, round % 2 === 1 ? 1 : 0.8)
			})
		})
		this.points.set([this.a.x, this.a.y, this.a.z])
		const rub = air.slack * 0.9
		forRange(1, KNOTS, i => {
			this.ground(i * 3, low, rub)
		})
	}

	private draw(l: number, square: number, share: number) {
		const way = this.way(this.line, l - 3, l)
		const far = way.dot(way) + 1e-9
		const f = ((far - square) / (far + square)) * share
		const back = l > 3 ? f * 0.5 : 0
		this.nudge(l - 3, way, back)
		if (!this.tied || l < LAST * 3) this.nudge(l, way, back - f)
	}
}
