// The stroke behind each weapon, and what a heavy gathers from the air into it.
import {Number} from 'effect'

import type {Edges, Sweep} from './edges.ts'
import {PerBody} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, beat, tick, within} from './values.ts'

import type {Fighter} from '#rules/fighter.ts'
import {clamp, forRange} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const FLASH = VALUES.charge.flash
const CHARGE = VALUES.charge

class Charge {
	// How full it is, and how long ago it became so.
	share = 0
	full = 9
	seed = 0
	readonly spark = new Vec()

	watch(body: Fighter, sweep: Sweep, dt: number) {
		const share = body.act.heavy && !body.act.let ? clamp((body.act.t + body.act.held) / body.feel.load.full) : 0
		this.full += dt
		if (share >= 1 && this.share < 1) {
			this.spark.set(sweep.tip)
			this.seed = grain(body.mark, 3)
			this.full = 0
		}
		this.share = share
	}
}

export class Blades implements FightEffect {
	private readonly charges = new PerBody(() => new Charge())
	private readonly edges: Edges
	private readonly pen: Pen
	private readonly at = new Vec()
	private readonly way = new Vec()
	constructor(kit: Kit) {
		this.edges = kit.edges
		this.pen = kit.pen
	}
	step(frame: Picture) {
		for (const one of frame.standing) {
			this.charges.of(one.body).watch(one.body, this.edges.of(one.body), frame.seconds)
		}
	}
	draw(frame: Picture) {
		for (const one of frame.standing) {
			const charge = this.charges.of(one.body)
			const sweep = this.edges.of(one.body)
			this.pen.dip(one.colour)
			if (charge.share > 0) this.gather(charge.share, sweep, tick(frame.wall), one.body.slot)
			this.flash(charge)
			sweep.draw(this.pen)
		}
	}
	private flash(charge: Charge) {
		const k = beat(charge.full)
		if (k >= FLASH.long.length) return
		this.pen.choose(ink(MARK.line, DYE.amber), charge.seed, FLASH.lift)
		forRange(0, FLASH.lines, i => {
			this.pen.direction(0.3 + k * FLASH.turns + (i * Math.PI) / FLASH.lines, this.way)
			this.way.scale(FLASH.long[k] ?? 0)
			this.pen.dart(this.at.sum(charge.spark, this.way, -0.5), this.way, FLASH.width, FLASH.tip)
		})
	}
	private gather(share: number, sweep: Sweep, now: number, slot: number) {
		const isFull = share > 0.98
		forRange(0, Math.floor(within(CHARGE.gather.count, share)), i => {
			const seed = grain(i + now * 0.37, Number.increment(slot))
			const far = within(CHARGE.gather.far, share) * within(CHARGE.gather.scatter, grain(seed, 4))
			this.pen.direction(grain(seed, 3) * 2 * Math.PI, this.way)
			this.at.between(sweep.base, sweep.tip, within(CHARGE.gather.along, grain(seed, 2))).add(this.way, far)
			this.pen.choose(ink(MARK.line, isFull || i % 3 !== 0 ? DYE.paper : DYE.own), seed, CHARGE.gather.lift)
			this.pen.dart(
				this.at,
				this.way.scale(-far * CHARGE.gather.long),
				within(CHARGE.gather.width, share),
				CHARGE.gather.tip
			)
		})
		this.pen.choose(
			ink(MARK.piece, DYE.paper, isFull ? DYE.paper : DYE.own),
			now * 0.13,
			CHARGE.core.lift,
			CHARGE.core.outline
		)
		this.way.difference(sweep.tip, sweep.base).scale(within(CHARGE.core.length, share))
		this.pen.dart(sweep.base, this.way, within(CHARGE.core.width, share), CHARGE.core.tip)
	}
}
