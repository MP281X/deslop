// One centreline, head first. Keep its samples in the world so a held hit
// stays put when the camera moves. Only its thickness belongs to the view.
import {Array, Number} from 'effect'

import {Point} from './pen.ts'
import type {Pen} from './pen.ts'

import {forRange, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const STEPS = 24
class Sample extends Vec {
	xView = 0
	yView = 0
	run = 0
}

// The range of projected headings. It stops before any segment doubles back:
// parallel cross sections across its middle then cannot intersect, even at a
// tight turn or when looking straight down the sword.
class Fan {
	low = 0
	high = 0
	begin(angle: number) {
		this.low = angle
		this.high = angle
	}
	// False if the line would double back.
	widen(angle: number) {
		const heading = angle + Number.round(((this.low + this.high) / 2 - angle) / (2 * Math.PI), 0) * 2 * Math.PI
		const low = smaller(this.low, heading)
		const high = larger(this.high, heading)
		if (high - low > 2.25) return false
		this.low = low
		this.high = high
		return true
	}
}

// Shared scratch.
class Nib {
	private readonly samples = Array.makeBy(42, () => new Sample())
	private readonly offset = new Vec()
	private readonly side = new Vec()
	private readonly line = Array.makeBy(Number.increment(STEPS), () => new Vec())
	private readonly previous = new Vec()
	private readonly edge = new Point()
	private readonly fan = new Fan()
	private count = 0
	private stopped = false
	private sample(i: number) {
		return this.samples[i] ?? new Sample()
	}
	begin() {
		this.count = 0
		this.stopped = false
	}
	take(pen: Pen, at: Vec) {
		if (this.stopped) return
		this.offset.difference(at, pen.eye)
		const depth = pen.forward.dot(this.offset)
		if (depth < 0.15) {
			this.stopped = true
			return
		}
		const p = this.sample(this.count)
		p.set(at)
		p.xView = pen.right.dot(this.offset) / depth
		p.yView = pen.up.dot(this.offset) / depth
		p.run = 0
		if (this.count === 0 || this.reaches()) this.count = Number.increment(this.count)
	}
	// Whether it goes on far enough from the last one to be a part of the line.
	private reaches() {
		const p = this.sample(this.count)
		const last = this.sample(Number.decrement(this.count))
		const x = p.xView - last.xView
		const y = p.yView - last.yView
		const length = Math.hypot(x, y)
		const first = this.count === 1
		if (length < (first ? 0.032 : 0.003)) return false
		const angle = Math.atan2(y, x)
		if (first) this.fan.begin(angle)
		else this.stopped = !this.fan.widen(angle)
		p.run = last.run + length
		return !this.stopped
	}
	private point(i: number) {
		return this.line[i] ?? this.edge
	}
	// Convex averages round the joins without overshooting either end.
	private soften() {
		this.previous.set(this.point(0))
		forRange(1, STEPS, i => {
			const p = this.point(i)
			this.offset.set(p)
			p.scale(2)
				.add(this.previous)
				.add(this.point(Number.increment(i)))
				.scale(0.25)
			this.previous.set(this.offset)
		})
	}
	draw(pen: Pen, width: number) {
		if (this.count < 2 || !pen.room(2 * Number.increment(STEPS), STEPS * 6)) return
		const tail = this.sample(Number.decrement(this.count))
		const head = this.sample(0)
		const chord = Math.hypot(tail.xView - head.xView, tail.yView - head.yView)
		const shown = smooth(chord, 0.016, 0.06)
		if (shown <= 0) return
		this.edge.wear = (1 - pen.wear) * (1 - shown)
		pen.direction((this.fan.low + this.fan.high + Math.PI) / 2, this.side)
		const limit = (chord * 0.072) / (1 + 0.24 * (this.fan.high - this.fan.low))
		const walk = {i: 1}
		forRange(0, Number.increment(STEPS), i => {
			const s = i / STEPS
			const run = tail.run * s
			while (walk.i < Number.decrement(this.count) && this.sample(walk.i).run < run) walk.i = Number.increment(walk.i)
			const a = this.sample(Number.decrement(walk.i))
			const b = this.sample(walk.i)
			this.point(i).between(a, b, (run - a.run) / (b.run - a.run))
		})
		forRange(0, 6, () => this.soften())
		forRange(0, Number.increment(STEPS), i => {
			const s = i / STEPS
			const run = tail.run * s
			const point = this.point(i)
			const depth = pen.forward.dot(this.offset.difference(point, pen.eye))
			const t = 1 - s
			const pressure = Math.sin(Math.PI * t ** 1.4) ** 0.82
			const half = smaller(width, depth * limit) * pressure
			const k = pen.corner(this.edge.sum(point, this.side, -half), run, -1, t)
			pen.corner(this.edge.sum(point, this.side, half), run, 1, t)
			if (i > 0) pen.join(k)
		})
	}
}
const NIB = new Nib()

export class Cut {
	private readonly path = Array.makeBy(42, () => new Vec())
	private count = 0
	reset(head: Vec) {
		this.count = 1
		this.path[0].set(head)
	}
	append(at: Vec) {
		this.path[this.count]?.set(at)
		this.count = Number.increment(this.count)
	}
	draw(pen: Pen, width: number) {
		NIB.begin()
		forRange(0, this.count, i => NIB.take(pen, this.path[i] ?? pen.eye))
		NIB.draw(pen, width)
	}
}
