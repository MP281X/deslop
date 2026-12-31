// What flies out of the street that burns behind Torn paper: a few while he is whole, a shower while he is torn open.
import {Array, Number} from 'effect'

import {PerBody, Recent} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import {larger, lerp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {WIND_UNIT} from '#rules/weather.ts'

const EMBERS = VALUES.embers

class Ember {
	readonly at = new Vec()
	readonly way = new Vec()
	born = -Infinity
	life = 0
	seed = 0
}

export class Embers implements FightEffect {
	private readonly embers = new Recent(64, () => new Ember())
	// Of each body, what is due before the next one flies, in seconds.
	private readonly owed = new PerBody(() => ({due: 0}))
	private readonly pen: Pen
	private readonly at = new Vec()
	private readonly way = new Vec()
	constructor(pen: Pen) {
		this.pen = pen
	}

	fly(at: Vec, way: Vec, wall: number, life: number) {
		const ember = this.embers.next()
		ember.at.set(at)
		ember.way.set(way)
		ember.born = wall
		ember.life = life
		ember.seed = grain(0.7, this.embers.count)
	}

	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (ROSTER[one.body.kind.name].embers && !frame.calm) this.shed(one, frame)
		}
		for (const ember of this.embers.all) {
			const t = frame.wall - ember.born
			if (Number.between(t, {maximum: ember.life, minimum: 0})) this.glow(ember, t, frame)
		}
	}

	// He sheds them from the tear, which runs from his chest to his hips.
	private shed(one: Standing, frame: Picture) {
		const rip: number = one.body.tear.rip
		const each = 1 / lerp(EMBERS.many.whole, EMBERS.many.open, rip)
		const owed = this.owed.of(one.body)
		const due = smaller(owed.due + frame.seconds, 0.2)
		const count = Math.floor(due / each)
		owed.due = due - count * each
		if (one.body.dead || one.body.act.liesFlat || count === 0) return
		const s = Math.sin(one.body.yaw)
		const c = Math.cos(one.body.yaw)
		for (const nth of Array.range(1, count)) {
			const seed = this.embers.count + nth * 0.31
			const side = (grain(seed, 2) - 0.5) * lerp(EMBERS.aside.whole, EMBERS.aside.open, rip)
			const speed = lerp(EMBERS.out.whole, EMBERS.out.open, rip) * within(EMBERS.scatter, grain(seed, 3))
			this.at.between(one.body.rig.pelvis.at, one.body.rig.chest.at, 1.3 * grain(seed, 1))
			this.at.x += one.at.x - one.body.place.x + s * 0.14 + c * side
			this.at.y += one.at.y - one.body.place.y
			this.at.z += one.at.z - one.body.place.z + c * 0.14 - s * side
			this.way.put(s * speed + c * side * 1.4, within(EMBERS.up, grain(seed, 4)), c * speed - s * side * 1.4)
			this.fly(this.at, this.way, frame.wall, within(EMBERS.life, grain(seed, 5)))
		}
	}

	private glow(ember: Ember, t: number, frame: Picture) {
		const old = t / ember.life
		const drift = frame.environment.wind(ember.at.x, ember.at.z, t * 0.5) * t * t
		const gone = t * (1 - EMBERS.slows * old)
		this.at.put(
			ember.at.x + ember.way.x * gone + WIND_UNIT.x * drift,
			ember.at.y + ember.way.y * t,
			ember.at.z + ember.way.z * gone + WIND_UNIT.z * drift
		)
		if (this.at.distance(this.pen.eye) > EMBERS.far) return
		const half = within(EMBERS.long, ember.seed) * (1 - EMBERS.shrinks * old)
		const speed = larger(0.01, ember.way.length())
		this.pen.choose(ink(MARK.line, old < EMBERS.reddens ? DYE.amber : DYE.red), ember.seed, EMBERS.lift)
		this.pen.strip(3, (point, _, i) => {
			point.sum(this.at, ember.way, (half * Number.decrement(i)) / speed)
			point.setTip(larger(0.001, i === 1 ? EMBERS.width * larger(half, this.pen.wide(EMBERS.pixels, point)) : 0))
		})
	}
}
