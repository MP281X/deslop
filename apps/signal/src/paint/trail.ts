// The hood, mantle and boots leave separate strokes. Sample the displayed
// joints, not the physical centre: a rope can carry him up, then sideways.
import {Array, Number} from 'effect'

import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import type {ActorPose} from '#render/cast.ts'
import type {Fighter} from '#rules/fighter.ts'
import {atNum, clamp, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const HOLD = 32
const EAT = [0.3, 0.62, 0.86]
const LINES: readonly LineSpec[] = [
	{bone: 4, dark: DYE.ownDark, high: 1.7, light: DYE.own, long: 1.9, offset: 0.02, width: 0.05},
	{bone: 2, dark: DYE.own, high: 1.38, light: DYE.paper, long: 1.5, offset: 0, width: 0.062},
	{bone: 15, dark: DYE.shade, high: 0.12, light: DYE.paper, long: 1.7, offset: 0.02, width: 0.032},
	{bone: 16, dark: DYE.ownDark, high: 0.12, light: DYE.own, long: 1.25, offset: 0.05, width: 0.032}
]

// The point at a given height on the unposed piece, in this picture's axes.
export function bone(matrix: Float32Array, nth: number, height: number, point: Vec) {
	const start = nth * 12
	return point.put(
		Math.fround(atNum(matrix, Number.increment(start)) * height + atNum(matrix, start + 3)),
		Math.fround(atNum(matrix, start + 5) * height + atNum(matrix, start + 7)),
		Math.fround(atNum(matrix, start + 9) * height + atNum(matrix, start + 11))
	)
}

type LineSpec = {
	readonly bone: number
	readonly dark: number
	readonly high: number
	readonly light: number
	readonly long: number
	readonly offset: number
	readonly width: number
}

class Line {
	private readonly history = Array.makeBy(HOLD, () => new Vec())
	private readonly difference = new Vec()
	private readonly distances = new Float64Array(HOLD)
	private readonly spec: LineSpec
	private readonly nth: number
	constructor(spec: LineSpec, nth: number) {
		this.spec = spec
		this.nth = nth
	}
	note(pose: ActorPose, index: number) {
		bone(pose.pieces, this.spec.bone, this.spec.high, this.sample(index))
	}
	private sample(index: number) {
		return this.history[index % HOLD] ?? new Vec()
	}
	private atDistance(distance: number, trail: Trail, point: Vec) {
		const last = Number.decrement(trail.count)
		const range = smaller(last, Number.decrement(HOLD))
		const seek = {i: 0}
		while (seek.i < range && atNum(this.distances, seek.i) < distance) seek.i = Number.increment(seek.i)
		const prev = larger(0, Number.decrement(seek.i))
		const from = atNum(this.distances, seek.i)
		const to = atNum(this.distances, prev)
		const u = from > to ? clamp((from - distance) / (from - to)) : 0
		point.between(this.sample(last - seek.i), this.sample(last - prev), u).add(trail.dir, -larger(0, distance - from))
		point.put(point.x, larger(trail.low, point.y + this.spec.offset), point.z)
	}
	draw(pen: Pen, trail: Trail, step: number) {
		const last = Number.decrement(trail.count)
		const end = this.sample(last)
		const count = smaller(trail.count, HOLD)
		for (const i of Array.range(0, Number.decrement(count))) {
			this.distances[i] = this.difference.difference(end, this.sample(last - i)).dot(trail.dir)
		}
		const gap = 0.34 + 0.05 * this.nth
		const far = atNum(this.distances, Number.decrement(count))
		if (far < gap + 0.25) return
		const more = trail.speed > 0 ? clamp(trail.speed / 9, 0.6, 3.4) : 1
		const from = lerp(smaller(far + 0.25, this.spec.long * more + gap), gap, trail.on ? 0 : atNum(EAT, step))
		const seed = trail.seed + this.nth * 0.13
		const width = this.spec.width * more
		for (const edge of [true, false]) {
			if (edge) pen.choose(ink(MARK.line, DYE.ink), seed, 1, -0.3)
			else pen.choose(ink(MARK.brush, this.spec.light, this.spec.dark), seed, 1, -0.27)
			pen.strip(16, {flat: false}, step * (edge ? 0.08 : 0.13), (point, t, i) => {
				this.atDistance(lerp(from, gap, t), trail, point)
				const half =
					smaller(width, pen.wide(17 * larger(1, more * 0.75), point)) * Math.sin(Math.PI * t ** 1.35) ** 0.8 + 0.001
				const rim = edge ? pen.wide(3.5, point) * Math.sin((Math.PI * (i + 0.5)) / 16) : 0
				point.setTip(half + rim, larger((1 - t) ** 1.5 * 0.6, smooth(t, 0.72, 1) * 0.5))
			})
		}
	}
}

export class Trail {
	readonly dir = new Vec()
	low = 0
	count = 0
	speed = 0
	seed = 0
	on = false
	private end = 9
	private flight = false
	private mark = -1
	private readonly lines = Array.map(LINES, (line, nth) => new Line(line, nth))
	private start(hero: Fighter) {
		this.on = true
		this.count = 0
		this.end = 0
		this.seed = grain(hero.begun, 3)
		this.speed = 0
		this.low = hero.place.y + hero.ground.ride + 0.05
		const angle = hero.yaw + hero.act.dir
		this.dir.put(Math.sin(angle), 0, Math.cos(angle))
	}
	private fly(hero: Fighter) {
		const x: number = hero.velocity.x
		const y: number = hero.vy
		const z: number = hero.velocity.z
		const speed = Math.hypot(x, y, z)
		if (!this.flight && speed > 4) {
			this.start(hero)
			this.flight = true
		}
		if (!this.flight) return
		if (speed > 4) {
			if (this.speed > 0 && (this.dir.x * x + this.dir.y * y + this.dir.z * z) / speed < 0.5) this.count = 0
			this.dir.put(x / speed, y / speed, z / speed)
		}
		this.speed = speed
		this.low = -1e9
		this.end = 0
	}
	stop() {
		if (!this.on) return
		this.flight = false
		this.on = false
		this.end = 0
	}
	private follow(hero: Fighter) {
		if (hero.mark !== this.mark) {
			this.mark = hero.mark
			if (hero.act.name === 'dodge' || hero.act.name === 'hop') this.start(hero)
		}
		if (hero.alt > 0 && hero.act.flies) this.fly(hero)
		else if (this.flight) this.stop()
	}
	draw(hero: Fighter, pose: ActorPose, pen: Pen, dt: number) {
		this.follow(hero)
		this.end += dt
		if (this.on) {
			for (const line of this.lines) line.note(pose, this.count)
			this.count = Number.increment(this.count)
			if (this.end > 0.45 && !this.flight) this.stop()
		}
		const step = this.on ? 0 : Math.floor(this.end * 24 + 0.001)
		if (this.count < 3 || step > 2 || (this.flight && this.speed < 4)) return
		for (const line of this.lines) line.draw(pen, this, step)
	}
}
