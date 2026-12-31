// Where each weapon has been. It paints only where its tip has actually passed, and a blow or a scrape reads its track.
import {Array, Number, Option} from 'effect'

import {bone} from './bone.ts'
import {Cut} from './cut.ts'
import {PerBody, sideOf, weightOf} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, beat} from './values.ts'
import type {Weight} from './values.ts'

import type {Pose} from '#figure/pose.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const HOLD = 40
// The piece that is the weapon.
const WEAPON = 19

class Edge {
	at = 0
	readonly tip = new Vec()
	readonly base = new Vec()
}

export class Sweep {
	readonly base = new Vec()
	readonly tip = new Vec()
	readonly speed = new Vec()
	private readonly owner: Fighter
	private readonly history = Array.makeBy(HOLD, () => new Edge())
	private readonly last = new Vec()
	private readonly local = new Vec()
	private readonly cut = new Cut()
	private readonly now = new Edge()
	private count = 0
	private start = 0
	private finish = 0
	private seed = 0
	private fresh = true
	private live = false
	private hush = -1
	private end = 9
	// Of the move it began in, which may be over before it has faded.
	private weight: Weight = 'light'
	private red = false
	constructor(owner: Fighter) {
		this.owner = owner
	}

	private edge(index: number) {
		return this.history[index % HOLD] ?? this.now
	}

	private backwards(visit: (base: Vec, tip: Vec, at: number) => boolean, end: number, since: number, from: number) {
		const cursor = {i: end}
		while (cursor.i > larger(since, this.count - HOLD)) {
			cursor.i = Number.decrement(cursor.i)
			const edge = this.edge(cursor.i)
			if (edge.at < from || !visit(edge.base, edge.tip, edge.at)) break
		}
	}
	// Back along the stroke that is on its way.
	stroke(visit: (base: Vec, tip: Vec) => boolean) {
		this.backwards(visit, this.finish, this.start, 0)
	}
	// Back from now, stroke or not: a hit can arrive before the first fast pose.
	private track(visit: (base: Vec, tip: Vec, ago: number) => boolean) {
		const now = this.edge(Number.decrement(this.count)).at
		this.backwards((base, tip, at) => visit(base, tip, now - at), this.count, 0, now - VALUES.sweep.reads)
	}
	// How far along the edge a point lies.
	shareAt(at: Vec) {
		const x = this.tip.x - this.base.x
		const y = this.tip.y - this.base.y
		const z = this.tip.z - this.base.z
		const size = x * x + y * y + z * z
		return clamp(
			((at.x - this.base.x) * x + (at.y - this.base.y) * y + (at.z - this.base.z) * z) / (size === 0 ? 1 : size)
		)
	}

	// Keeps the track of the part of the blade that struck, at most so many metres of it, ending at contact.
	trace(cut: Cut, at: Vec, dir: Vec, most: number) {
		cut.reset(at)
		const share = this.shareAt(at)
		this.last.set(at)
		const back = {left: most, started: false}
		// Ease from the moving tip into the struck part. A near-hilt hit
		// alone can have almost no travel when viewed down the blade.
		this.track((base, tip, ago) => {
			this.local.between(base, tip, share + (1 - share) * smaller(1, ago / 0.05))
			if (!back.started && this.local.dot(dir) - at.dot(dir) > -0.02) return true
			const distance = this.local.distance(this.last)
			if (distance < 0.02) return true
			back.started = true
			this.last.between(this.last, this.local, smaller(1, back.left / distance))
			cut.append(this.last)
			back.left -= distance
			return back.left > 0
		})
	}

	watch(one: Standing, pose: Pose, frame: Picture) {
		this.last.set(this.tip)
		Option.match(VALUES.bodies[this.owner.kind.name].span, {
			// What strikes changes with the move: a fist, a claw, the fan or the whole beast.
			onNone: () => {
				shiftOf(one, this.local)
				this.base.sum(this.owner.blade.root, this.local)
				this.tip.sum(this.owner.blade.tip, this.local)
			},
			onSome: span => {
				bone(pose.pieces, WEAPON, this.local.put(0, span.from, 0), this.base)
				bone(pose.pieces, WEAPON, this.local.put(0, span.to, 0), this.tip)
			}
		})
		if (!this.fresh) {
			this.last.difference(this.tip, this.last).scale(1 / frame.seconds)
			this.speed.between(this.speed, this.last, 1 - Math.exp(-frame.seconds / 0.0091))
		}
		this.fresh = false
		this.remember(frame.wall)
		this.follow(frame.seconds)
	}
	private remember(at: number) {
		const edge = this.edge(this.count)
		edge.base.set(this.base)
		edge.tip.set(this.tip)
		edge.at = at
		this.count = Number.increment(this.count)
	}
	private follow(dt: number) {
		if (this.owner.fast > 0 && this.hush !== this.owner.mark) {
			if (!this.live) this.begin()
			this.finish = this.count
		} else if (this.live) {
			this.finish = this.count
			this.live = false
			this.end = 0
		} else {
			this.end += dt
		}
	}
	private begin() {
		this.live = true
		this.start = larger(0, this.count - 2)
		this.seed = grain(this.owner.mark, 7)
		this.weight = weightOf(this.owner.act.name, this.owner.slot)
		this.red = this.owner.act.def.warn === 'red'
	}
	// It met something: until the next stroke it paints no more.
	quiet() {
		this.hush = this.owner.mark
		this.live = false
		this.start = this.count
		this.finish = this.count
		this.end = 9
	}

	draw(pen: Pen) {
		const step = this.live ? 0 : beat(this.end + 0.02)
		if (this.finish - this.start < 2 || step >= VALUES.sweep.fade.length) return
		const side = VALUES.sweep[sideOf(this.owner.slot)]
		const size = VALUES.bodies[this.owner.kind.name].size
		const end = Number.decrement(this.finish)
		this.cut.reset(this.edge(end).tip)
		this.backwards(
			(_base, tip) => {
				this.cut.append(tip)
				return true
			},
			end,
			this.start,
			this.edge(end).at - side.lasts
		)
		const foe = ink(MARK.enemy, this.red ? DYE.red : DYE.white, DYE.ink)
		pen.choose(this.owner.kind.foe ? foe : ink(MARK.blade, DYE.paper, DYE.own), this.seed, side.lift * size)
		pen.fade(VALUES.sweep.fade[step] ?? 1)
		this.cut.draw(pen, VALUES.sweep.width[this.weight] * size)
	}
}

export class Edges implements FightEffect {
	private readonly all = new PerBody(body => new Sweep(body))
	of(body: Fighter) {
		return this.all.of(body)
	}
	step(frame: Picture) {
		for (const one of frame.standing) {
			Option.map(frame.pose(one.nth), pose => {
				this.of(one.body).watch(one, pose, frame)
			})
		}
	}
}
