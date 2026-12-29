// One centreline, head first. Keep its samples in the world so a held hit
// stays put when the camera moves. Only its thickness belongs to the view.
import {Array, Number} from 'effect'

import type {Pen} from './pen.ts'

import {forRange, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const STEPS = 24
class Sample extends Vec {
	xView = 0
	yView = 0
	run = 0
}

// Shared scratch. Bisect the range of projected headings, stopping before
// any segment doubles back. Parallel cross sections then cannot intersect,
// even at a tight turn or when looking straight down the sword.
class Nib {
	private readonly samples = Array.makeBy(42, () => new Sample())
	private readonly offset = new Vec()
	private readonly side = new Vec()
	private readonly line = Array.makeBy(Number.increment(STEPS), () => new Vec())
	private readonly previous = new Vec()
	private readonly edge = new Vec()
	private count = 0
	private low = 0
	private high = 0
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
		if (this.count > 0) {
			const last = this.sample(Number.decrement(this.count))
			const x = p.xView - last.xView
			const y = p.yView - last.yView
			const length = Math.hypot(x, y)
			if (length < (this.count === 1 ? 0.032 : 0.003)) return
			const angle = Math.atan2(y, x)
			if (this.count === 1) {
				this.low = angle
				this.high = angle
			} else {
				const heading = angle + Number.round(((this.low + this.high) / 2 - angle) / (2 * Math.PI), 0) * 2 * Math.PI
				const low = smaller(this.low, heading)
				const high = larger(this.high, heading)
				if (high - low > 2.25) {
					this.stopped = true
					return
				}
				this.low = low
				this.high = high
			}
			p.run = last.run + length
		}
		this.count = Number.increment(this.count)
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
	draw(pen: Pen, width: number, fade: number) {
		if (this.count < 2 || !pen.room(2 * Number.increment(STEPS), STEPS * 6)) return
		const tail = this.sample(Number.decrement(this.count))
		const head = this.sample(0)
		const chord = Math.hypot(tail.xView - head.xView, tail.yView - head.yView)
		const alpha = (1 - fade) * smooth(chord, 0.016, 0.06)
		if (alpha <= 0) return
		pen.direction((this.low + this.high + Math.PI) / 2, this.side)
		const limit = (chord * 0.072) / (1 + 0.24 * (this.high - this.low))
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
			const k = pen.corner(this.edge.sum(point, this.side, -half), run, -1, 1 - alpha, t)
			pen.corner(this.edge.sum(point, this.side, half), run, 1, 1 - alpha, t)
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
	draw(pen: Pen, width: number, fade: number) {
		NIB.begin()
		forRange(0, this.count, i => NIB.take(pen, this.path[i] ?? pen.eye))
		NIB.draw(pen, width, fade)
	}
}
