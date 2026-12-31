// The Caged light runs: his light is there first. In .45 of the time it has gone the whole way, and lies there
// until the edge comes. Behind him the point of his sword runs over the ground.
import {Array, Number, Option} from 'effect'

import {STAIN} from './ground.ts'
import type {Ground, Place} from './ground.ts'

import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Act} from '#rules/act.ts'
import {clamp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Metres of the way that one mark covers.
const PART = 1.6
const DOWN = new Vec(0, -1, 0)

export class Run {
	private act: Option.Option<Act> = Option.none()
	private readonly at = new Vec()
	private dragged = 0
	private drags = false
	private readonly last = new Vec()
	private long = 0
	private most = 0
	// The one it lights the way for.
	private readonly move: string
	private parts = Array.empty<Place>()
	private readonly shift = new Vec()
	private time = 0
	private readonly tip = new Vec()
	private readonly way = new Vec()

	constructor(move: string) {
		this.move = move
	}

	step(one: Standing, ground: Ground, dt: number, options: {readonly calm: boolean}) {
		const act: Act = one.body.act
		if (act.name !== this.move || one.body.dead) {
			for (const part of this.parts) part.close()
			this.parts = []
			this.act = Option.none()
			this.drags = false
			return
		}
		if (!Option.contains(this.act, act)) {
			this.act = Option.some(act)
			this.drags = false
			if (act.t < 0.3) this.begin(one, act, ground)
		}
		this.time += dt
		const share = clamp(this.time / (this.most * (options.calm ? 0.12 : 0.45)))
		const far = 0.001 + (this.long + 0.3) * (1 - (1 - share) ** 1.6)
		for (const part of this.parts) if (part.kind === STAIN.lane) part.sink(far)
		this.drag(one, act, ground)
	}

	private begin(one: Standing, act: Act, ground: Ground) {
		const from = act.def.roams[0]
		this.time = 0
		this.most = (from - act.t) / act.rate + act.def.touch - from
		this.long = one.body.range + PART
		this.way.put(Math.sin(one.body.course), 0, Math.cos(one.body.course))
		const count = smaller(6, Math.ceil(this.long / PART))
		const half = this.long / count / 2
		this.parts = Array.getSomes(
			Array.makeBy(count, nth => {
				this.at.put(one.at.x, Number.increment(one.at.y + one.body.ground.ride), one.at.z)
				this.at.add(this.way, Number.increment(2 * nth) * half)
				return this.lay(ground, {kind: STAIN.lane, life: this.most + 0.12, long: half, wide: 0.42}, 2 * nth * half)
			})
		)
	}

	private lay(
		ground: Ground,
		mark: {readonly kind: number; readonly life: number; readonly long: number; readonly wide: number},
		bend: number
	) {
		if (!ground.surface.ray(this.at, DOWN, 3)) return Option.none<Place>()
		return ground.lay(this.way, {...mark, bend, strength: 1, wait: 0})
	}

	private drag(one: Standing, act: Act, ground: Ground) {
		const foot = one.at.y + one.body.ground.ride
		this.tip.sum(one.body.blade.tip, shiftOf(one, this.shift))
		if (one.body.fast > 0 || act.struck || this.tip.y - foot > 0.3 || one.body.velocity.length() < 1) {
			this.drags = false
			return
		}
		if (!this.drags) {
			this.drags = true
			this.last.set(this.tip)
			return
		}
		const x = this.tip.x - this.last.x
		const z = this.tip.z - this.last.z
		const length = Math.hypot(x, z)
		if (length < 0.45) return
		this.at.put((this.tip.x + this.last.x) / 2, Number.increment(foot), (this.tip.z + this.last.z) / 2)
		this.way.put(x / length, 0, z / length)
		this.lay(ground, {kind: STAIN.trail, life: 1.1, long: length / 2, wide: 0.06}, this.dragged)
		this.dragged += length
		this.last.set(this.tip)
	}
}
