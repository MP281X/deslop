// The Caged light runs: his light is there first, and lies there until the edge comes. Behind him the point of his
// sword runs over the ground.
import {Array, Number, Option} from 'effect'

import {PerBody, WithKit} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import type {Ground, Place} from './ground.ts'
import {VALUES} from './values.ts'

import {ROSTER} from '#figure/roster.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Act} from '#rules/act.ts'
import {clamp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const LANE = VALUES.lane

class Lane {
	private readonly ground: Ground
	private act: Option.Option<Act> = Option.none()
	private parts: readonly Place[] = []
	// Metres of the way, seconds of the run, and how long it has been.
	private long = 0
	private most = 0
	private time = 0
	private dragged = 0
	private drags = false
	private readonly at = new Vec()
	private readonly last = new Vec()
	private readonly tip = new Vec()
	private readonly way = new Vec()
	constructor(ground: Ground) {
		this.ground = ground
	}

	step(one: Standing, frame: Picture, move: string) {
		const act: Act = one.body.act
		if (act.name !== move || one.body.dead) {
			this.stop()
			return
		}
		if (!Option.contains(this.act, act)) {
			this.act = Option.some(act)
			this.drags = false
			if (act.t < 0.3) this.begin(one, act)
		}
		this.time += frame.seconds
		const goes = frame.calm ? VALUES.lane.calm : VALUES.lane.goes
		const far = 0.001 + (this.long + 0.3) * (1 - (1 - clamp(this.time / (this.most * goes))) ** LANE.eases)
		for (const part of this.parts) part.grown = far
		this.drag(one, act)
	}
	private stop() {
		for (const part of this.parts) part.close()
		this.parts = []
		this.act = Option.none()
		this.drags = false
	}

	private begin(one: Standing, act: Act) {
		const from = act.def.roams[0]
		this.time = 0
		this.most = (from - act.t) / act.rate + act.def.touch - from
		this.long = one.body.range + LANE.part
		this.way.put(Math.sin(one.body.course), 0, Math.cos(one.body.course))
		const count = smaller(6, Math.ceil(this.long / LANE.part))
		const half = this.long / count / 2
		this.parts = Array.getSomes(
			Array.makeBy(count, nth => {
				this.at.put(one.at.x, Number.increment(one.at.y + one.body.ground.ride), one.at.z)
				this.at.add(this.way, Number.increment(2 * nth) * half)
				return this.ground.drop(this.at, this.way, {
					...LANE.light,
					bend: 2 * nth * half,
					life: this.most + LANE.over,
					long: half
				})
			})
		)
	}

	private drag(one: Standing, act: Act) {
		const foot = one.at.y + one.body.ground.ride
		shiftOf(one, this.tip).add(one.body.blade.tip)
		if (one.body.fast > 0 || act.struck || this.tip.y - foot > LANE.touches || one.body.velocity.length() < 1) {
			this.drags = false
			return
		}
		if (!this.drags) {
			this.drags = true
			this.last.set(this.tip)
			return
		}
		this.way.difference(this.tip, this.last)
		this.way.y = 0
		const length = this.way.length()
		if (length < LANE.step) return
		this.at.put((this.tip.x + this.last.x) / 2, Number.increment(foot), (this.tip.z + this.last.z) / 2)
		this.ground.drop(this.at, this.way.unit(), {...LANE.scratch, bend: this.dragged, long: length / 2})
		this.dragged += length
		this.last.set(this.tip)
	}
}

export class Lanes extends WithKit implements FightEffect {
	private readonly lanes = new PerBody(() => new Lane(this.kit.ground))
	draw(frame: Picture) {
		for (const one of frame.standing) {
			Option.map(ROSTER[one.body.kind.name].lane, move => {
				this.lanes.of(one.body).step(one, frame, move)
			})
		}
	}
}
