// White closes round the jaws, red opens into teeth. Both belong to the weapon, also while it turns.
import {HashSet, Option} from 'effect'

import type {Edges, Sweep} from './edges.ts'
import {PerBody, standingAt} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, tick, within} from './values.ts'

import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/kinds.ts'
import {clamp, larger, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const WARNING = VALUES.warning
const ANSWERED = HashSet.make<string[]>('block', 'hit', 'parry')
type Jaw = {readonly from: number; readonly round: number; readonly wide: {readonly from: number; readonly to: number}}

class Sign {
	// Without one it does not warn.
	dye = 0
	private lasts = 0
	private left = 0
	private move = ''
	// How far the blow has come.
	get run() {
		return clamp(1 - this.left / this.lasts)
	}
	begin(event: WireEvent) {
		this.dye = event.n === 'red' ? DYE.red : DYE.white
		this.lasts = larger(VALUES.warning.shortest, event.ms / 1000)
		this.left = this.lasts
		this.move = NAMES[event.move] ?? ''
	}
	step(body: Fighter, dt: number) {
		this.left -= dt
		if (this.left < -VALUES.warning.over || body.dead || body.act.name !== this.move) this.dye = 0
	}
}

export class Warnings implements FightEffect {
	private readonly signs = new PerBody(() => new Sign())
	private readonly edges: Edges
	private readonly pen: Pen
	private readonly from = new Vec()
	private readonly way = new Vec()
	private readonly side = new Vec()
	constructor(pen: Pen, edges: Edges) {
		this.edges = edges
		this.pen = pen
	}
	of(body: Fighter) {
		return this.signs.of(body)
	}
	step(frame: Picture) {
		for (const one of frame.standing) this.of(one.body).step(one.body, frame.seconds)
	}
	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'white' && event.n !== 'red' && !HashSet.has(ANSWERED, event.n)) return
		Option.map(standingAt(frame, event.source), one => {
			const sign = this.of(one.body)
			// Once the blow has met somebody it is too late for it.
			if (HashSet.has(ANSWERED, event.n)) sign.dye = 0
			else sign.begin(event)
		})
	}
	draw(frame: Picture) {
		const shake = (tick(frame.wall) % 2) * WARNING.shake
		for (const one of frame.standing) {
			const sign = this.of(one.body)
			if (sign.dye !== 0) this.warn(sign, this.edges.of(one.body), shake)
		}
	}
	private warn(sign: Sign, sweep: Sweep, shake: number) {
		const run: number = sign.run
		const start = WARNING.from * run
		const end = within(WARNING.to, run)
		this.from.between(sweep.base, sweep.tip, -0.5)
		this.way.difference(sweep.tip, this.from)
		this.pen.choose(ink(MARK.piece, sign.dye), 0.4 + shake, WARNING.lift, WARNING.outline)
		if (sign.dye === DYE.white) {
			this.from.add(this.way, start)
			this.way.scale(end - start)
			this.back(0.4 + shake)
			this.side.sum(this.from, this.way, (1 - WARNING.back.long) / 2)
			this.way.scale(WARNING.back.long)
			this.pen.dart(this.side, this.way, WARNING.white.width * WARNING.back.wide, WARNING.white.tip)
			this.pen.choose(ink(MARK.piece, sign.dye), 0.4 + shake, WARNING.lift, WARNING.outline)
			this.pen.dart(this.from, this.way.scale(1 / WARNING.back.long), WARNING.white.width, WARNING.white.tip)
			for (const jaw of WARNING.white.jaws) this.jaw(sweep.tip, jaw, shake, run)
			return
		}
		this.side.cross(this.way, this.pen.forward).unit()
		this.pen.strip(WARNING.red.teeth, (point, t, i) => {
			point
				.sum(this.from, this.way, lerp(start, end, t))
				.add(this.side, (i % 2 === 0 ? -1 : 1) * within(WARNING.red.side, run))
			point.setTip(WARNING.red.width * Math.sin(Math.PI * lerp(0.12, 0.8, t)))
		})
	}
	private back(seed: number) {
		this.pen.choose(ink(MARK.brush, DYE.ink), seed, WARNING.lift - 0.05)
	}
	private jaw(tip: Vec, jaw: Jaw, shake: number, run: number) {
		const seed = 0.1 * jaw.from + shake
		this.back(seed)
		this.ring(tip, jaw, seed, {run, wide: WARNING.back.wide})
		this.pen.choose(ink(MARK.piece, DYE.white), seed, WARNING.lift, WARNING.ringOutline)
		this.ring(tip, jaw, seed, {run, wide: 1})
	}
	private ring(tip: Vec, jaw: Jaw, seed: number, how: {readonly run: number; readonly wide: number}) {
		this.pen.strip(14, (point, t, index) => {
			this.pen.direction(jaw.from + t * jaw.round, point)
			point.scale(within(WARNING.white.ring, how.run) * within(jaw.wide, t)).add(tip)
			point.setTip(
				within(WARNING.white.ringWidth, how.run) *
					how.wide *
					Math.sin(Math.PI * lerp(0.03, 0.94, t ** 0.6)) *
					(0.8 + 0.4 * grain(seed, index))
			)
		})
	}
}
