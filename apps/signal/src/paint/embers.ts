// What flies out of the street that burns behind Torn paper: a few while he is whole, a shower while he is torn open.
import {Array, Number, Predicate} from 'effect'

import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import type {Standing} from '#hands/subject.ts'
import type {Environment} from '#render/environment.ts'
import type {Fighter} from '#rules/fighter.ts'
import {lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {WIND_UNIT} from '#rules/weather.ts'

const MOST = 64
// Metres from the eye beyond which none is drawn.
const SEEN = 26
const WIDTHS = [0, 0.42, 0] as const

class Ember {
	readonly at = new Vec()
	readonly way = new Vec()
	born = -Infinity
	life = 0
	seed = 0
}

export class Embers {
	private readonly all = Array.makeBy(MOST, () => new Ember())
	private readonly at = new Vec()
	private count = 0
	// Of each body, what is due before the next one flies, in pictures of time.
	private readonly owed = new WeakMap<Fighter, number>()
	private readonly pen: Pen
	private readonly way = new Vec()

	constructor(pen: Pen) {
		this.pen = pen
	}

	fly(at: Vec, way: Vec, wall: number, life: number) {
		const ember = this.all[this.count % MOST]
		this.count = Number.increment(this.count)
		if (Predicate.isUndefined(ember)) return
		ember.at.set(at)
		ember.way.set(way)
		ember.born = wall
		ember.life = life
		ember.seed = grain(0.7, this.count)
	}

	// He sheds them from the tear, which runs from his chest to his hips.
	shed(one: Standing, wall: number, seconds: number) {
		const rip: number = one.body.tear.rip
		const each = 1 / lerp(4, 46, rip)
		const due = Number.min((this.owed.get(one.body) ?? 0) + seconds, 0.2)
		const many = Math.floor(due / each)
		this.owed.set(one.body, due - many * each)
		if (one.body.dead || one.body.act.liesFlat || many === 0) return
		const s = Math.sin(one.body.yaw)
		const c = Math.cos(one.body.yaw)
		for (const nth of Array.range(1, many)) {
			const seed = this.count + nth * 0.31
			const side = (grain(seed, 2) - 0.5) * lerp(0.12, 0.75, rip)
			const out = lerp(0.25, 1.1, rip) * (0.5 + grain(seed, 3))
			this.at.between(one.body.rig.pelvis.at, one.body.rig.chest.at, 1.3 * grain(seed, 1))
			this.at.x += one.at.x - one.body.place.x + s * 0.14 + c * side
			this.at.y += one.at.y - one.body.place.y
			this.at.z += one.at.z - one.body.place.z + c * 0.14 - s * side
			this.way.put(s * out + c * side * 1.4, 0.5 + 1.1 * grain(seed, 4), c * out - s * side * 1.4)
			this.fly(this.at, this.way, wall, 0.45 + 0.7 * grain(seed, 5))
		}
	}

	draw(environment: Environment) {
		for (const ember of this.all) {
			const t = environment.time - ember.born
			if (Number.between(t, {maximum: ember.life, minimum: 0})) this.glow(ember, t, environment)
		}
	}

	private glow(ember: Ember, t: number, environment: Environment) {
		const old = t / ember.life
		const drift = environment.wind(ember.at.x, ember.at.z, t * 0.5) * t * t
		const slows = t * (1 - 0.35 * old)
		this.at.put(
			ember.at.x + ember.way.x * slows + WIND_UNIT.x * drift,
			ember.at.y + ember.way.y * t,
			ember.at.z + ember.way.z * slows + WIND_UNIT.z * drift
		)
		if (this.at.distance(this.pen.eye) > SEEN) return
		const long = (0.022 + 0.03 * ember.seed) * (1 - 0.7 * old)
		const speed = Number.max(0.01, ember.way.length())
		this.pen.choose(ink(MARK.line, old < 0.55 ? DYE.amber : DYE.red), ember.seed, 1, 0.06)
		this.pen.strip(3, {flat: false}, 0, (point, _, i) => {
			point.sum(this.at, ember.way, (long * Number.decrement(i)) / speed)
			point.setTip(Number.max(0.001, (WIDTHS[i] ?? 0) * Number.max(long, this.pen.wide(2.6, point))))
		})
	}
}
