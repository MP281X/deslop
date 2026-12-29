// Lay a strip between the last few places of the blade, growing it outwards
// at the tip. Edge-on it must still read as a brush, never a hair.
import {Array, Number, String} from 'effect'

import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {bone} from './trail.ts'

import type {ActorPose} from '#render/cast.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const HOLD = 40
const THIN = [1, 0.62, 0.3, 0.13]
const EAT = [0, 0.3, 0.58, 0.8]
const DRY = [0, 0.08, 0.2, 0.34]
const THIRD_RE = /3|slam|fall|plunge/u
const AXES = ['x', 'y', 'z'] as const
// Of those whose handle takes up a part of it.
const SPANS: Readonly<Record<string, Span>> = {first: {from: 0.55, to: 1.5}, hero: {from: 0.25, to: 1.42}}

function curve(a: number, b: number, c: number, d: number, t: number) {
	return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
}

class Edge {
	at = 0
	readonly tip = new Vec()
	readonly base = new Vec()
}
class Pair {
	readonly outer = new Vec()
	readonly delta = new Vec()
	readonly side = new Vec()
	width = 0
	t = 0
}

// Shared by all the blades; one sweep is finished before the next begins.
const PAIRS = Array.makeBy(48, () => new Pair())
function pair(i: number) {
	return PAIRS[i] ?? new Pair()
}

type Span = {readonly from: number; readonly to: number}

type Layer = {
	readonly broad: number
	readonly late: number
	readonly offset: number
	readonly paint: number
	readonly seed: number
	readonly wear: number
}

export class Sweep {
	readonly base = new Vec()
	readonly tip = new Vec()
	readonly foe: boolean
	// Metres along the weapon between which it paints.
	private readonly span: Span
	private readonly pen: Pen
	private readonly history = Array.makeBy(HOLD, () => new Edge())
	readonly speed = new Vec()
	private readonly last = new Vec()
	private readonly a = new Vec()
	private readonly b = new Vec()
	private readonly tmp = new Vec()
	private readonly now = new Edge()
	private first = 0
	private count = 0
	private total = 0
	private steps = 0
	private seed = 0
	private fresh = true
	private name = ''
	private heavy = false
	private third = false
	private colour: number = DYE.paper
	private live = false
	private hush = -1
	private end = 9
	private touched = 9
	constructor(pen: Pen, owner: Fighter) {
		this.pen = pen
		this.foe = owner.kind.foe
		this.span = SPANS[owner.kind.name] ?? owner.rig.build.weapon
	}

	private edge(index: number) {
		return this.history[index % HOLD] ?? this.now
	}

	backwards(visit: (base: Vec, tip: Vec) => boolean) {
		const cursor = {i: this.count}
		while (cursor.i > larger(0, this.count - HOLD)) {
			cursor.i = Number.decrement(cursor.i)
			const edge = this.edge(cursor.i)
			if (!visit(edge.base, edge.tip)) break
		}
	}
	private remember(at: number) {
		const edge = this.edge(this.count)
		edge.base.set(this.base)
		edge.tip.set(this.tip)
		edge.at = at
		this.count = Number.increment(this.count)
	}

	watch(owner: Fighter, pose: ActorPose, clock: number, dt: number) {
		this.last.set(this.tip)
		bone(pose.pieces, 19, this.span.from, this.base)
		bone(pose.pieces, 19, this.span.to, this.tip)
		if (!this.fresh) {
			this.tmp.difference(this.tip, this.last).scale(1 / dt)
			this.speed.between(this.speed, this.tmp, 1 - Math.exp(-dt / 0.0091))
		}
		this.fresh = false
		const fast = owner.fast > 0 && this.hush !== owner.mark
		if (fast && !this.live) this.begin(owner, clock, dt)
		if (this.live) {
			if (this.edge(Number.decrement(this.count)).tip.distance(this.tip) > 0.05) this.remember(clock)
			if (!fast) {
				this.live = false
				this.end = 0
			}
		} else {
			this.end += dt
		}
		this.touched += dt
	}
	private begin(owner: Fighter, clock: number, dt: number) {
		this.live = true
		this.count = 0
		this.touched = 9
		this.seed = grain(owner.mark, 7)
		this.name = owner.act.name
		this.heavy = String.includes(this.name, 'heavy')
		this.third = String.isNonEmpty(this.name) && THIRD_RE.test(this.name)
		this.colour = owner.act.def.warn === 'red' ? DYE.red : DYE.white
		this.remember(clock - dt)
		this.edge(0).tip.add(this.speed, -dt)
	}
	touch() {
		this.touched = 0
	}
	quiet(owner: Fighter) {
		this.hush = owner.mark
		this.live = false
		this.count = 0
		this.touched = 9
		this.end = 9
	}
	private get age() {
		if (!this.live) return smaller(this.touched, this.end + 0.02)
		return this.touched < 8 ? this.touched : 0
	}
	draw(clock: number) {
		const step = Math.floor(this.age * 24 + 0.001)
		if (this.count < 2 || step > 3) return
		this.first = larger(0, this.count - HOLD)
		const from = clock - (this.foe ? 0.085 : 0.115)
		while (this.first < this.count - 2 && this.edge(this.first).at < from) this.first = Number.increment(this.first)
		this.total = this.count - this.first
		if (this.live && this.count < HOLD) {
			this.now.base.set(this.base)
			this.now.tip.set(this.tip)
			this.total = Number.increment(this.total)
		}
		this.steps = smaller(48, Number.increment(Number.decrement(this.total) * 5))
		this.shape((THIN[step] ?? 0) * (step === 0 && !this.live ? 0.8 : 1))
		this.layers(step, Math.floor(clock * 24))
	}

	private sample(i: number) {
		return i === this.count ? this.now : this.edge(i)
	}
	private path(index: number, deep: number, long: number) {
		const point = pair(index)
		point.t = index / Number.decrement(this.steps)
		const s = point.t * Number.decrement(this.total)
		const k = smaller(this.total - 2, Math.floor(s))
		const t = s - k
		const before = this.sample(this.first + larger(0, Number.decrement(k)))
		const here = this.sample(this.first + k)
		const next = this.sample(Number.increment(this.first + k))
		const after = this.sample(this.first + smaller(Number.decrement(this.total), k + 2))
		const reach = 1 + Number.decrement(long) * Math.sin(Math.PI * smaller(1, point.t * 1.05)) ** 0.7
		const share = point.t ** 1.15 * deep * (0.94 + 0.06 * Math.sin(point.t * 13 + this.seed * 20))
		for (const axis of AXES) {
			const tip = curve(before.tip[axis], here.tip[axis], next.tip[axis], after.tip[axis], t)
			const base = curve(before.base[axis], here.base[axis], next.base[axis], after.base[axis], t)
			const out = base + (tip - base) * reach
			point.outer[axis] = Math.fround(out)
			point.delta[axis] = Math.fround(lerp(out, base, share)) - point.outer[axis]
		}
	}

	private shape(thin: number) {
		const long = 1.05 + (this.heavy ? 0.3 : 0.04) + (this.foe ? 0.05 : 0.08)
		const deep = this.third ? 0.66 : 0.72
		forRange(0, this.steps, i => this.path(i, this.heavy ? 0.86 : deep, long))
		const sum = {width: 0}
		forRange(0, this.steps, i => {
			const p = pair(i)
			this.a.difference(
				pair(smaller(Number.decrement(this.steps), Number.increment(i))).outer,
				pair(larger(0, Number.decrement(i))).outer
			)
			this.b.difference(this.pen.eye, p.outer)
			p.side.cross(this.a, this.b).unit()
			p.width = p.delta.dot(p.side)
			sum.width += p.width
		})
		const sign = sum.width < 0 ? -1 : 1
		forRange(0, this.steps, i => {
			const p = pair(i)
			const least = (this.heavy ? 0.46 : 0.34) * p.t ** 0.9
			if (p.width * sign < least) p.delta.add(p.side, sign * (least - p.width * sign))
		})
		forRange(0, 3, () => this.soften())
		const pixels = this.heavy ? 330 : 240
		forRange(0, this.steps, i => {
			const p = pair(i)
			const trim = (1 - 0.6 * smooth(p.t, 0.93, 1)) * thin
			const most = smaller(this.heavy ? 1.05 : 0.82, this.pen.wide(this.foe ? 140 : pixels, p.outer))
			const length = p.delta.length()
			p.delta.scale(trim * (this.foe ? lerp(0.08, 1, p.t) : 1) * smaller(1, most / (length === 0 ? 1 : length)))
		})
	}

	private soften() {
		this.last.set(pair(0).delta)
		forRange(1, this.steps, i => {
			const p = pair(i)
			const next = pair(smaller(Number.increment(i), Number.decrement(this.steps)))
			this.tmp.set(p.delta)
			p.delta.scale(2).add(this.last).add(next.delta).scale(0.25)
			this.last.set(this.tmp)
		})
	}

	private layers(step: number, tick: number) {
		const seed = this.seed + (this.live ? 0 : step * 0.07)
		const wear = DRY[step] ?? 0
		const eat = EAT[step] ?? 0
		if (!this.foe && !this.heavy && this.touched > 8) {
			this.layer(eat, {
				broad: 0.62,
				late: 0,
				offset: 0,
				paint: ink(MARK.brush, DYE.paper, DYE.own),
				seed,
				wear: 0.4 + wear
			})
			return
		}
		if (this.heavy || this.third) {
			this.layer(eat, {
				broad: 1.12,
				late: 0.35,
				offset: 0.09,
				paint: ink(MARK.brush, DYE.ink, this.foe ? this.colour : DYE.ownDark),
				seed: this.seed + 0.3 + tick * 0.01,
				wear: 0.12 + wear
			})
		}
		this.layer(eat, {
			broad: 1,
			late: 0,
			offset: 0,
			paint: this.foe ? ink(MARK.enemy, this.colour, DYE.ink) : ink(MARK.blade, DYE.paper, DYE.own),
			seed,
			wear
		})
		if (!this.foe && (this.heavy || String.includes(this.name, '2'))) {
			const start = 2 * Math.ceil((eat * Number.decrement(this.steps)) / 2)
			this.pen.choose(ink(MARK.line, DYE.ink), this.seed + 0.6, 2, 0.5)
			this.pen.strip(Math.ceil((this.steps - start) / 2), {flat: false}, wear, (point, _u, i) => {
				const p = pair(start + i * 2)
				point.sum(p.outer, p.delta, this.heavy ? -0.13 : 0.44)
				point.setTip(0.017 * Math.sin(Math.PI * p.t))
			})
		}
	}

	private layer(eat: number, layer: Layer) {
		if (!this.pen.room(this.steps * 2, this.steps * 6)) return
		this.pen.choose(layer.paint, layer.seed, this.foe ? 2.4 : 2.6, this.foe ? 0.3 : 0.45)
		const line = {length: 0, started: false}
		forRange(0, this.steps, i => {
			const p = pair(i)
			if (p.t < eat * (1 - layer.late) - 0.001) return
			const k = (p.t - eat) / (1 - eat)
			if (i > 0) line.length += p.outer.distance(pair(Number.decrement(i)).outer)
			const length = p.delta.length()
			const off = smaller(layer.offset, length * 0.3) / (length === 0 ? 1 : length)
			const wear = layer.wear + (1 - smooth(k, 0, 0.3)) * 0.34
			const a = this.pen.corner(this.tmp.sum(p.outer, p.delta, layer.broad * clamp(k / 0.25)), line.length, -1, wear, k)
			this.pen.corner(this.tmp.sum(p.outer, p.delta, -off), line.length, 1, wear, k)
			if (line.started) this.pen.join(a)
			line.started = true
		})
	}
}
