// Follow the part of the blade that actually met flesh. Fit its path from
// the last positions, then carry the turn out through the other side.
import {Array, Number} from 'effect'

import {DYE, MARK, STRIDE, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import type {Sweep} from './sweep.ts'

import {clamp, forRange, larger, smaller, smooth} from '#rules/math.ts'
import {Vec, roundPoint} from '#rules/vector.ts'

const LENGTH = 17
const DRY = [0, 0.18, 0.4, 0.62, 0.82]
const AXES = ['x', 'y', 'z'] as const

class Trace {
	private readonly points = Array.makeBy(64, () => new Vec())
	private readonly along = new Vec()
	private readonly turn = new Vec()
	private readonly here = new Vec()
	private readonly next = new Vec()
	private readonly step = new Vec()
	private count = 0
	private length = 0
	private point(i: number) {
		return this.points[i] ?? this.here
	}

	private append(point: Vec, back: number) {
		const last = this.point(Number.decrement(this.count))
		const distance = point.distance(last)
		if (distance < 0.02) return true
		const take = smaller(distance, back - this.length)
		roundPoint(this.point(this.count).between(last, point, take / distance))
		this.count = Number.increment(this.count)
		this.length += take
		return this.length < back && this.count < 62
	}
	private past(sweep: Sweep, at: Vec, dir: Vec, back: number) {
		this.count = 1
		this.length = 0
		roundPoint(this.point(0).set(at))
		this.along.difference(sweep.tip, sweep.base)
		const size = this.along.dot(this.along)
		const share = clamp(this.next.difference(at, sweep.base).dot(this.along) / (size === 0 ? 1 : size), 0, 1.1)
		sweep.backwards((base, tip) => {
			this.here.between(base, tip, share)
			if (this.count < 2 && this.next.difference(this.here, at).dot(dir) > -0.02) return true
			return this.append(this.here, back)
		})
		if (this.length >= back) return
		const last = this.point(Number.decrement(this.count))
		this.step.difference(last, this.point(larger(0, this.count - 2)))
		if (this.step.length() < 0.01) this.step.scaled(dir, -1)
		else this.step.unit()
		roundPoint(this.point(this.count).sum(last, this.step, back - this.length))
		this.count = Number.increment(this.count)
	}
	private bend(at: Vec, dir: Vec) {
		const walk = {i: 0, r: 0}
		while (walk.i < this.count - 2 && walk.r < 0.4) {
			walk.r += this.point(walk.i).distance(this.point(Number.increment(walk.i)))
			walk.i = Number.increment(walk.i)
		}
		this.turn.difference(at, this.point(walk.i))
		const size = this.turn.length()
		const length = size === 0 ? 1 : size
		for (const axis of AXES) {
			this.turn[axis] = clamp(((dir[axis] - this.turn[axis] / length) * 2) / larger(length, 0.15), -2.2, 2.2)
		}
	}
	private behind(distance: number, out: Vec) {
		const walk = {i: 0, r: distance}
		while (walk.i < this.count - 2) {
			const step = this.point(walk.i).distance(this.point(Number.increment(walk.i)))
			if (walk.r <= step) break
			walk.r -= step
			walk.i = Number.increment(walk.i)
		}
		const a = this.point(walk.i)
		const b = this.point(Number.increment(walk.i))
		const length = a.distance(b)
		roundPoint(out.between(a, b, smaller(1, walk.r / (length === 0 ? 1 : length))))
	}
	write(path: Vec[], sweep: Sweep, at: Vec, dir: Vec, weight: number) {
		const back = [1.15, 1.4, 1.95][weight] ?? 1.4
		const on = [0.8, 0.95, 0.35][weight] ?? 0.95
		this.past(sweep, at, dir, back)
		this.bend(at, dir)
		const progress = {distance: 0}
		this.here.set(at)
		Array.forEach(path, (point, i) => {
			const distance = (i / Number.decrement(LENGTH)) * (back + on) - back
			if (distance < 0) {
				this.behind(-distance, point)
			} else {
				this.here.add(this.step.sum(dir, this.turn, distance).unit(), distance - progress.distance)
				progress.distance = distance
				roundPoint(point.set(this.here))
			}
		})
		forRange(0, 3, () => {
			this.here.set(path[0] ?? this.step)
			forRange(1, Number.decrement(LENGTH), i => {
				const point = path[i] ?? this.step
				this.next.set(point)
				roundPoint(
					point
						.scale(2)
						.add(this.here)
						.add(path[Number.increment(i)] ?? this.step)
						.scale(0.25)
				)
				this.here.set(this.next)
			})
		})
	}
}

// Scratch only: the 17 samples survive on the impact.
const TRACE = new Trace()
export class Contact {
	private readonly path = Array.makeBy(LENGTH, () => new Vec())
	capture(sweep: Sweep, at: Vec, dir: Vec, weight: number) {
		TRACE.write(this.path, sweep, at, dir, weight)
	}
	// The contact stays fixed in world space. Only the ink dries, tail first.
	heavy(pen: Pen, scale: number, k: number, seed: number, options: {readonly calm: boolean}) {
		const width = options.calm ? 0.09 : 0.2 * scale
		pen.choose(ink(MARK.heavy, DYE.paper, DYE.red), seed, 2, 0.72)
		const dry = DRY[k] ?? 1
		pen.strip(LENGTH, {flat: false}, dry * 0.7, (point, t, i) => {
			point.set(this.path[i] ?? point)
			const pressure = Math.sin(Math.PI * t ** 1.42) ** 0.72
			point.setTip(width * pressure * (1 - 0.55 * dry), larger(0, dry - t) * 1.3)
		})
	}
	draw(pen: Pen, width: number, k: number, frames: number, core: number, seed: number) {
		pen.choose(ink(MARK.slash, core, DYE.ink), seed, 2, 1)
		const first = pen.count
		pen.strip(LENGTH, {flat: false}, k < 2 ? 0 : 0.22 + (0.5 * Number.decrement(k)) / (frames - 2), (point, t, i) => {
			point.set(this.path[i] ?? point)
			point.setTip(width * 1.25 * Math.sin(Math.PI * t ** 1.5) ** 0.8 + 0.002, 1.5 * larger(0, (DRY[k] ?? 0) - t))
		})
		forRange(first, pen.count, i => {
			pen.vertices.set(
				[0.05 + smooth(Math.floor((i - first) / 2) / Number.decrement(LENGTH), 0.12, 0.5)],
				i * STRIDE + 3
			)
		})
	}
}
