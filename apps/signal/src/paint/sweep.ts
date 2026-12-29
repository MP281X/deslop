// The blade paints only where its tip has actually passed.
import {Array, Number, String} from 'effect'

import {Cut} from './cut.ts'
import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {bone} from './trail.ts'

import type {ActorPose} from '#render/cast.ts'
import type {Fighter} from '#rules/fighter.ts'
import {larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const HOLD = 40
const FADE = [0, 0.22, 0.57, 0.85]
// Of those whose handle takes up a part of it.
const SPANS: Readonly<Record<string, Span>> = {first: {from: 0.55, to: 1.5}, hero: {from: 0.25, to: 1.42}}

class Edge {
	at = 0
	readonly tip = new Vec()
	readonly base = new Vec()
}
type Span = {readonly from: number; readonly to: number}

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
	private readonly cut = new Cut()
	private start = 0
	private finish = 0
	private readonly tmp = new Vec()
	private readonly now = new Edge()
	private count = 0
	private seed = 0
	private fresh = true
	private heavy = false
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

	backwards(visit: (base: Vec, tip: Vec, at: number) => boolean, since = this.start, from = 0, end = this.finish) {
		const cursor = {i: end}
		while (cursor.i > larger(since, this.count - HOLD)) {
			cursor.i = Number.decrement(cursor.i)
			const edge = this.edge(cursor.i)
			if (edge.at < from || !visit(edge.base, edge.tip, edge.at)) break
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
		// A hit can arrive before the first fast pose. Keep its actual lead-in
		// separately from the interval exposed as a visible sweep.
		this.remember(clock)
		if (owner.mark !== this.hush) this.hush = -1
		const fast = owner.fast > 0 && this.hush !== owner.mark
		if (fast && !this.live) this.begin(owner)
		if (this.live) {
			this.finish = this.count
			if (!fast) {
				this.live = false
				this.end = 0
			}
		} else {
			this.end += dt
		}
		this.touched += dt
	}
	contact(visit: (base: Vec, tip: Vec, ago: number) => boolean) {
		const now = this.edge(Number.decrement(this.count)).at
		this.backwards((base, tip, at) => visit(base, tip, now - at), 0, now - 0.115, this.count)
	}
	private begin(owner: Fighter) {
		this.live = true
		this.start = larger(0, this.count - 2)
		this.touched = 9
		this.seed = grain(owner.mark, 7)
		this.heavy = String.includes(owner.act.name, 'heavy')
		this.colour = owner.act.def.warn === 'red' ? DYE.red : DYE.white
	}
	touch() {
		this.touched = 0
	}
	quiet(owner: Fighter) {
		this.hush = owner.mark
		this.live = false
		this.start = this.count
		this.finish = this.count
		this.touched = 9
		this.end = 9
	}
	private get age() {
		if (!this.live) return smaller(this.touched, this.end + 0.02)
		return this.touched < 8 ? this.touched : 0
	}
	draw() {
		const step = Math.floor(this.age * 24 + 0.001)
		if (this.finish - this.start < 2 || step > 3) return
		const end = Number.decrement(this.finish)
		const from = this.edge(end).at - (this.foe ? 0.085 : 0.115)
		this.cut.reset(this.edge(end).tip)
		this.backwards(
			(_base, tip) => {
				this.cut.append(tip)
				return true
			},
			this.start,
			from,
			end
		)
		const paint = this.foe ? ink(MARK.enemy, this.colour, DYE.ink) : ink(MARK.blade, DYE.paper, DYE.own)
		this.pen.choose(paint, this.seed, 2, this.foe ? 0.3 : 0.45)
		this.cut.draw(this.pen, this.heavy ? 0.21 : 0.135, FADE[step] ?? 1)
	}
}
