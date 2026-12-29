// White closes around the jaws; red opens into teeth. Both belong to the
// blade, including during a turn. A heavy gathers strokes from the air.
import {Number} from 'effect'

import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {Sweep} from './sweep.ts'
import {Trail} from './trail.ts'

import type {ActorPose} from '#render/cast.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {clamp, forRange, larger, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const LENGTHS = [0.6, 0.84, 0.6, 0.32]

export class Blade {
	readonly sweep: Sweep
	readonly trail = new Trail()
	private readonly pen: Pen
	private readonly owner: Fighter
	private readonly origin = new Vec()
	private readonly dir = new Vec()
	private readonly side = new Vec()
	private readonly spark = new Vec()
	private charge = 0
	private burst = 9
	private seed = 0
	private warning = ''
	private left = 0
	private duration = 0
	sign = 0

	constructor(owner: Fighter, pen: Pen) {
		this.owner = owner
		this.pen = pen
		this.sweep = new Sweep(pen, owner)
	}
	watch(pose: ActorPose, clock: number, dt: number) {
		this.sweep.watch(this.owner, pose, clock, dt)
		const level =
			this.owner.act.heavy && !this.owner.act.let ? clamp((this.owner.act.t + this.owner.act.held) / 0.9) : 0
		this.burst += dt
		if (level >= 1 && this.charge < 1) {
			this.spark.set(this.sweep.tip)
			this.seed = grain(this.owner.mark, 3)
			this.burst = 0
		}
		this.charge = level
		this.left -= dt
		if (this.left < -0.05 || this.owner.dead || this.owner.act.name !== this.warning) this.sign = 0
	}

	get red() {
		return this.owner.act.def.warn === 'red'
	}
	disarm() {
		this.sign = 0
	}
	stop() {
		this.sweep.quiet(this.owner)
	}
	hear(event: WireEvent) {
		if (event.n === 'white' || event.n === 'red') {
			this.sign = event.n === 'red' ? DYE.red : DYE.white
			this.warning = NAMES[event.move] ?? ''
			this.duration = larger(0.08, event.ms / 1000)
			this.left = this.duration
		} else if (event.n === 'hit' || event.n === 'deep') {
			this.sweep.touch()
		} else if ((event.n === 'wall' && NAMES[event.move] !== 'body') || event.n === 'block' || event.n === 'parry') {
			this.sweep.quiet(this.owner)
		}
	}
	draw(clock: number) {
		const tick = Math.floor(clock * 24)
		if (this.charge > 0) this.gather(tick)
		if (this.burst < 0.17) this.star()
		this.sweep.draw(clock)
	}
	private star() {
		const k = Math.floor(this.burst * 24 + 0.001)
		const length = LENGTHS[k] ?? 0
		forRange(0, 2, i => {
			this.pen.direction(0.3 + k * 0.4 + (i * Math.PI) / 2, this.dir)
			this.pen.choose(ink(MARK.line, DYE.white), this.seed, 2, 0.5)
			this.pen.dart(this.origin.sum(this.spark, this.dir, -length / 2), this.dir, length, 0.016, 0.5)
		})
	}
	private gather(tick: number) {
		const c: number = this.charge
		forRange(0, 2 + Math.floor(c * 5), i => {
			const seed = grain(i + tick * 0.37, Number.increment(this.owner.slot))
			const r = lerp(0.75, 0.3, c) * (0.7 + 0.6 * grain(seed, 4))
			this.pen.direction(grain(seed, 3) * 2 * Math.PI, this.dir)
			this.origin.between(this.sweep.base, this.sweep.tip, lerp(0.15, 1, grain(seed, 2))).add(this.dir, r)
			this.pen.choose(ink(MARK.line, c > 0.98 || i % 3 !== 0 ? DYE.paper : DYE.own), seed, 2, 0.5)
			this.pen.dart(this.origin, this.dir.scale(-1), r * 0.72, 0.012 + 0.016 * c, 0.8)
		})
		this.pen.choose(ink(MARK.piece, DYE.paper, c > 0.98 ? DYE.paper : DYE.own), tick * 0.13, 1.8, 0.35)
		this.pen.dart(
			this.sweep.base,
			this.dir.difference(this.sweep.tip, this.sweep.base),
			lerp(0.25, 1, c) * 1.05,
			0.02 + 0.03 * c,
			0.6
		)
	}

	warn(tick: number) {
		if (this.sign === 0) return
		const run = clamp(1 - this.left / this.duration)
		const j = (tick % 2) * 0.03
		this.origin.between(this.sweep.base, this.sweep.tip, -0.5)
		this.dir.difference(this.sweep.tip, this.origin)
		const start = 0.55 * run
		const end = lerp(0.45, 1.04, run)
		this.pen.choose(ink(MARK.piece, this.sign), 0.4 + j, 2.4, 1.6)
		if (this.sign === DYE.white) {
			this.pen.dart(this.origin.add(this.dir, start), this.dir, end - start, 0.096, 0.72)
			forRange(0, 2, i => this.ring(i, j, run))
		} else {
			this.side.cross(this.dir, this.pen.forward).unit()
			this.pen.strip(9, {flat: false}, 0, (point, t, i) => {
				point
					.sum(this.origin, this.dir, lerp(start, end, t))
					.add(this.side, (i % 2 === 0 ? -1 : 1) * lerp(0.08, 0.19, run))
				point.setTip(0.074 * Math.sin(Math.PI * lerp(0.12, 0.8, t)))
			})
		}
	}

	private ring(i: number, j: number, run: number) {
		const seed = 0.7 + i * 0.2 + j
		this.pen.choose(ink(MARK.piece, DYE.white), seed, 2.2, 1.6)
		this.pen.strip(14, {flat: false}, 0, (point, t, index) => {
			const r = lerp(0.62, 0.2, run) * (1 + 0.025 * Math.sin(t * 7 + seed * 50))
			this.pen.direction(0.5 + i * Math.PI + t * 2.75, point)
			point.scale(r).add(this.sweep.tip)
			point.setTip(
				(0.03 + 0.022 * run) * Math.sin(Math.PI * lerp(0.06, 0.94, t)) ** 0.7 * (0.92 + 0.16 * grain(seed, index))
			)
		})
	}
}
