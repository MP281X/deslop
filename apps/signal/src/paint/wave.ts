// The same opening, bend and speed as the hitting edge. No history of the
// drawing: the server's clock and seed suffice, even when a stop arrives late.
import {Array, Function, Number} from 'effect'

import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import {WAVE_SPEED} from '#rules/crescent.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import {atNum, clamp, forRange, isFiniteNumber, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const DRY = 0.26
const BRUSHES = [
	[-1, 0.35, 0.06, DYE.paper, DYE.paper, 0, 0.16, 0.3],
	[-0.45, 1, 0.055, DYE.paper, DYE.paper, 0.1, 0.24, 0.14],
	[-0.9, 0.85, 0.058, DYE.ink, DYE.ink, 0.16, 0.1, 0.36],
	[-0.2, 0.96, 0.036, DYE.own, DYE.ownDark, 0.3, 0.12, 0.05],
	[-0.98, 0.1, 0.032, DYE.own, DYE.ownDark, 0.42, 0.05, 0.2]
] as const
const THREADS = [DYE.ink, DYE.paper, DYE.ink, DYE.own]

function bow(a: number, m: number, b: number) {
	return (u: number) => lerp(lerp(a, m, u), lerp(m, b, u), u)
}

type Curve = (u: number) => number

export class Wave {
	readonly event: WireEvent
	private readonly colour: number
	private readonly pen: Pen
	private readonly land: Land
	private readonly spot = new Vec()
	private readonly s: number
	private readonly c: number
	private old = 0
	private run = 0
	private dry = 0
	private done = 0
	private thin = 0
	private t = 0
	private stop: number
	constructor(event: WireEvent, colour: number, pen: Pen, land: Land) {
		this.colour = colour
		this.event = event
		this.pen = pen
		this.land = land
		this.s = Math.sin(event.yaw)
		this.c = Math.cos(event.yaw)
		this.stop = smaller(9, event.end)
	}

	shorten(event: WireEvent) {
		if (
			event.source !== this.event.source ||
			event.seed !== this.event.seed ||
			Math.abs(event.t - this.event.t) > 0.001
		) {
			return false
		}
		this.stop = smaller(event.end, this.stop)
		return true
	}

	draw(clock: number, options: {readonly edges: boolean}) {
		this.t = clock - this.event.t / 1000
		this.done = larger(0, this.t - this.stop / WAVE_SPEED)
		if (this.t < 0 || this.done > DRY + 0.5) return
		this.pen.dip(this.colour)
		this.run = smaller(this.stop, this.t * WAVE_SPEED)
		const gone = clamp(this.done / DRY)
		this.old = clamp((this.run / 9 - 0.1) / 0.9)
		this.thin = (1 - 0.6 * this.old) * (1 - 0.6 * gone)
		this.dry = 0.27 * this.old + 0.6 * gone
		this.track(-0.75, 0.035, 0.1)
		this.track(0, 0.03, 0.2)
		this.track(0.68, 0.035, 0.3)
		if (gone < 1) this.shape()
		if (options.edges && this.t < 0.15 && this.pen.room(120, 120)) this.edges()
	}

	private front(run: number, p: number, time: number, back: number, up: number, options: {readonly track: boolean}) {
		const a = run - 1.2 * p * p
		const h = p * lerp(1.7, 1.3, clamp(run / 9)) * smooth(time, -0.05, 0.05)
		const x = this.event.x + this.s * a - this.c * h - this.s * back
		const z = this.event.z + this.c * a + this.s * h - this.c * back
		const ground = this.land.floor(options.track ? x : Math.fround(x), options.track ? z : Math.fround(z), this.event.y)
		return this.spot.put(x, (isFiniteNumber(ground) ? ground : this.event.y) + up, z)
	}

	private track(p: number, width: number, seed: number) {
		const from = larger(0, this.run - 4)
		if (this.run - from < 0.5) return
		this.pen.choose(ink(MARK.brush, DYE.ink), this.event.seed + seed, 1, 0.12)
		this.pen.strip(12, {flat: true}, 0.12 + 0.3 * this.old + 0.8 * clamp(this.done / (DRY + 0.4)), (point, u) => {
			point.set(this.front(lerp(from, this.run - 0.3, u), p, 1, 0, 0.03, {track: true}))
			point.setTip(width * Math.sin(Math.PI * u) ** 0.6 * (1 - 0.5 * this.old) + 0.001, (1 - u) * 0.4)
		})
	}

	private pull(stroke: {
		readonly back: Curve
		readonly count?: number
		readonly fat: number
		readonly from: number
		readonly paint: number
		readonly seed: number
		readonly to: number
		readonly up: Curve
		readonly w: number
		readonly wear: number
	}) {
		this.pen.choose(stroke.paint, this.event.seed + stroke.seed, 1, 0.2)
		this.pen.strip(stroke.count ?? 24, {flat: false}, larger(0, stroke.wear + this.dry), (point, u) => {
			const e = u < stroke.fat ? u / stroke.fat : (1 - u) / (1 - stroke.fat)
			const hit = this.front(
				this.run,
				lerp(stroke.from, stroke.to, u),
				this.t,
				larger(0, stroke.back(u)),
				stroke.up(u),
				{track: false}
			)
			point.put(Math.fround(hit.x), Math.fround(hit.y), Math.fround(hit.z))
			point.setTip(larger(stroke.w * this.thin, this.pen.waveWidth(point)) * e ** 1.15 + 0.0008, 0.16 * (1 - e))
		})
	}

	private shape() {
		Array.forEach(BRUSHES, (brush, i) => {
			const [a, b, w, lit, dark, o, start, end] = brush
			this.pull({
				back: bow(o, o * 0.4, o + 0.06),
				fat: 0.4 + 0.1 * (i % 2),
				from: a,
				paint: ink(MARK.brush, lit, dark),
				seed: i * 0.23,
				to: b,
				up: bow(start, 0.36 - 0.04 * i, end),
				w,
				wear: 0.2
			})
		})
		this.pull({
			back: Function.constant(0.01),
			fat: 0.5,
			from: -0.9,
			paint: ink(MARK.line, DYE.white),
			seed: 0.1,
			to: 0.9,
			up: bow(0.12, 0.3, 0.16),
			w: 0.024,
			wear: -0.1
		})
		this.pull({
			back: bow(0, 0.1, 0.1),
			fat: 0.4,
			from: -0.7,
			paint: ink(MARK.line, DYE.ink),
			seed: 0.35,
			to: 1,
			up: bow(0.34, 0.24, 0.04),
			w: 0.028,
			wear: 0
		})
		const seed: number = this.event.seed
		forRange(0, 9, i => {
			const centre = lerp(-0.75, 0.75, grain(i, seed + 6))
			const length = 0.25 + 0.35 * grain(i, seed + 7)
			this.pull({
				back: () => 0.7 * grain(i, seed + 12),
				count: 14,
				fat: 0.5,
				from: larger(-1, centre - length),
				paint: ink(MARK.line, atNum(THREADS, i % 4)),
				seed: 0.2 + i * 0.11,
				to: smaller(1, centre + length),
				up: bow(0.04 + 0.2 * grain(i, seed + 9), 0.05 + 0.32 * grain(i, seed + 10), 0.04 + 0.2 * grain(i, seed + 11)),
				w: 0.005 + 0.006 * grain(i, seed + 8),
				wear: 0.02
			})
		})
		forRange(0, 14, i => this.bit(i))
	}

	private bit(i: number) {
		const seed: number = this.event.seed
		const p = lerp(-0.8, 0.8, grain(i, Number.increment(seed)))
		const offset = 0.15 + 0.95 * grain(i, seed + 2) * smaller(1, this.t / 0.06) + 0.5 * this.old
		const length = (0.09 + 0.12 * grain(i, seed + 3)) * (1 - 0.3 * this.old)
		const up = 0.05 + 0.3 * grain(i, seed + 4)
		const width = 0.005 + 0.007 * grain(i, seed + 5)
		this.pen.choose(ink(MARK.line, i % 5 < 3 ? DYE.ink : DYE.paper), seed + i * 0.17, 1, 0.2)
		this.pen.strip(6, {flat: false}, this.dry * 0.5, (point, u) => {
			point.set(
				this.front(this.run, clamp(p + (u - 0.5) * length, -1, 1), this.t, offset + 0.1 * u, up + 0.03 * u, {
					track: false
				})
			)
			point.setTip(width * Math.sin(Math.PI * u) + 0.0008)
		})
	}

	private edges() {
		const seed: number = this.event.seed
		const z = Math.floor(this.t / 0.045)
		const fade = atNum([1, 0.8, 0.5, 0.5], z)
		this.pen.choose(ink(MARK.line, DYE.ink), seed, 1, -9)
		forRange(0, 40, i => {
			const angle = ((i + 0.8 * grain(i, seed + z)) / 40) * 2 * Math.PI
			const x = Math.cos(angle)
			const y = Math.sin(angle)
			const distance = 1 / larger(Math.abs(x), Math.abs(y))
			const length = (0.1 + 0.3 * grain(i, seed + 9 + z) ** 2) * fade
			const off = 0.007 + 0.014 * grain(i, seed + 5)
			const a = this.pen.corner(
				this.spot.put(x * distance * 1.03 - y * off, y * distance * 1.03 + x * off, 0),
				0,
				-0.2,
				0,
				0
			)
			const b = this.pen.corner(
				this.spot.put(x * distance * 1.03 + y * off, y * distance * 1.03 - x * off, 0),
				0,
				0.2,
				0,
				0
			)
			this.pen.triangle(
				a,
				b,
				this.pen.corner(this.spot.put(x * (distance - length), y * (distance - length), 0), 1, 0, 0, 0)
			)
		})
	}
}
