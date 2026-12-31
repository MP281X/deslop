// White closes round the jaws, red opens into teeth. Both belong to what strikes, also while it turns: a weapon, or a
// boss's own fist, claw or fan.
import {HashSet, Option} from 'effect'

import type {Edges, Sweep} from './edges.ts'
import {PerBody, standingAt} from './effect.ts'
import type {FightEffect, Picture} from './effect.ts'
import {Lies} from './floor.ts'
import type {Floor} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, tick, within} from './values.ts'
import type {Limb} from './values.ts'

// White closes round the jaws, red opens into teeth. Both belong to what strikes, also while it turns: a weapon, or a
// boss's own fist, claw or fan.
import {ROSTER} from '#figure/roster.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/kinds.ts'
import {clamp, larger, lerp} from '#rules/math.ts'
import {leftOf} from '#rules/motion.ts'
import {Vec} from '#rules/vector.ts'

const WARNING = VALUES.warning
const ANSWERED = HashSet.make<string[]>('block', 'hit', 'parry')
type Jaw = {readonly from: number; readonly round: number; readonly wide: {readonly from: number; readonly to: number}}

type Struck = {readonly base: Vec; readonly tip: Vec}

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
		// A friend can join halfway through the wind-up. Use the same clock as
		// the moving front, even after a late packet or a missed picture.
		if (body.carved) {
			this.lasts = larger(VALUES.warning.shortest, body.act.contact)
			this.left = body.act.contact - body.act.t
			this.dye = body.act.def.warn === 'red' ? DYE.red : DYE.white
			if (!body.act.sign || body.dead || this.left < -VALUES.warning.over) this.dye = 0
			return
		}
		this.left -= dt
		if (this.left < -VALUES.warning.over || body.dead || body.act.name !== this.move) this.dye = 0
	}
}

export class Warnings implements FightEffect {
	private readonly signs = new PerBody(() => new Sign())
	private readonly edges: Edges
	private readonly floor: Floor
	private readonly pen: Pen
	private readonly below = new Lies()
	private readonly limb = {base: new Vec(), tip: new Vec()}
	private readonly shift = new Vec()
	private readonly from = new Vec()
	private readonly way = new Vec()
	private readonly side = new Vec()
	constructor(pen: Pen, edges: Edges, floor: Floor) {
		this.edges = edges
		this.floor = floor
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
			else if (!one.body.carved) sign.begin(event)
		})
	}
	draw(frame: Picture) {
		const shake = (tick(frame.wall) % 2) * WARNING.shake
		for (const one of frame.standing) {
			const sign = this.of(one.body)
			if (sign.dye !== 0) this.drawSign(one, sign, shake)
		}
	}

	private drawSign(one: Standing, sign: Sign, shake: number) {
		const size = ROSTER[one.body.kind.name].size
		const sweep = this.edges.of(one.body)
		this.warn(sign, sweep, {shake, size})
		for (const limb of WARNING.also[one.body.act.name] ?? []) this.warn(sign, this.limbOf(one, limb), {shake, size})
		if (one.body.act.name === WARNING.falls.move) this.under(one, sign.run)
		if (one.body.act.name === WARNING.ground.move) this.trace(one, sweep, sign.run)
	}
	// Another part of him that strikes with the same blow.
	private limbOf(one: Standing, limb: Limb) {
		if (limb === 'fist') {
			this.limb.base.set(one.body.rig.arms[0].fore.at)
			one.body.rig.arms[0].hand.point(this.limb.tip, 0, -0.37, 0)
		} else {
			this.limb.base.set(one.body.rig.neck.at)
			if (limb === 'fan') one.body.rig.neck.point(this.limb.tip, 0, 1.04, -1.28)
			else one.body.rig.neck.point(this.limb.tip, 0, 1.4, 0)
		}
		shiftOf(one, this.shift)
		this.limb.base.add(this.shift)
		this.limb.tip.add(this.shift)
		return this.limb
	}
	// The ground a weight comes down on darkens until it is there.
	private under(one: Standing, run: number) {
		if (run < WARNING.falls.starts) return
		this.below.at.set(one.body.place)
		this.below.turn(one.body.yaw)
		const ahead = WARNING.falls.ahead + leftOf(one.body.act.def, one.body.act.reach, one.body.act.t)
		this.pen.choose(ink(MARK.shade, DYE.ink), 0.31, WARNING.falls.lift)
		this.pen.fade(WARNING.falls.wear * (1 - run) ** 1.2)
		this.pen.sheet(4, (u, v) => {
			// A square of fields, pressed round.
			const along = WARNING.falls.size * u * Math.sqrt(1 - (v * v) / 2)
			const across = WARNING.falls.size * v * Math.sqrt(1 - (u * u) / 2)
			return this.floor.lay(this.below, ahead + along, WARNING.falls.aside + across, 0.02)
		})
	}
	// What comes low is under the knee: its line lies on the ground too.
	private trace(one: Standing, sweep: Sweep, run: number) {
		this.pen.choose(ink(MARK.brush, DYE.red, DYE.wine), 0.6, WARNING.ground.lift)
		this.pen.fade(0.7 * (1 - run))
		this.pen.lie()
		this.pen.strip(WARNING.ground.points, (point, t) => {
			point.between(sweep.base, sweep.tip, lerp(0.1, 1.15, t))
			point.put(point.x, this.floor.height(point.x, point.z, one.at.y) + 0.03, point.z)
			point.setTip(WARNING.ground.width * run * Math.sin(Math.PI * lerp(0.1, 0.92, t)) + 0.001)
		})
	}
	private warn(sign: Sign, edge: Struck, how: {readonly shake: number; readonly size: number}) {
		const run: number = sign.run
		const start = WARNING.from * run
		const end = within(WARNING.to, run)
		this.from.between(edge.base, edge.tip, -0.5)
		this.way.difference(edge.tip, this.from)
		this.pen.choose(ink(MARK.piece, sign.dye), 0.4 + how.shake, WARNING.lift * how.size, WARNING.outline)
		if (sign.dye === DYE.white) {
			this.from.add(this.way, start)
			this.way.scale(end - start)
			this.back(0.4 + how.shake, how.size)
			this.side.sum(this.from, this.way, (1 - WARNING.back.long) / 2)
			this.way.scale(WARNING.back.long)
			this.pen.dart(this.side, this.way, WARNING.white.width * how.size * WARNING.back.wide, WARNING.white.tip)
			this.pen.choose(ink(MARK.piece, sign.dye), 0.4 + how.shake, WARNING.lift * how.size, WARNING.outline)
			this.way.scale(1 / WARNING.back.long)
			this.pen.dart(this.from, this.way, WARNING.white.width * how.size, WARNING.white.tip)
			for (const jaw of WARNING.white.jaws) this.jaw(edge.tip, jaw, {...how, run})
			return
		}
		this.side.cross(this.way, this.pen.forward).unit()
		this.pen.strip(WARNING.red.teeth, (point, t, i) => {
			point
				.sum(this.from, this.way, lerp(start, end, t))
				.add(this.side, (i % 2 === 0 ? -1 : 1) * how.size * within(WARNING.red.side, run))
			point.setTip(WARNING.red.width * how.size * Math.sin(Math.PI * lerp(0.12, 0.8, t)))
		})
	}
	private back(seed: number, size: number) {
		this.pen.choose(ink(MARK.brush, DYE.ink), seed, WARNING.lift * size - 0.05)
	}
	private jaw(tip: Vec, jaw: Jaw, how: {readonly run: number; readonly shake: number; readonly size: number}) {
		const seed = 0.1 * jaw.from + how.shake
		this.back(seed, how.size)
		this.ring(tip, jaw, seed, {run: how.run, size: how.size, wide: how.size * WARNING.back.wide})
		this.pen.choose(ink(MARK.piece, DYE.white), seed, WARNING.lift * how.size, WARNING.ringOutline)
		this.ring(tip, jaw, seed, {run: how.run, size: how.size, wide: how.size})
	}
	private ring(
		tip: Vec,
		jaw: Jaw,
		seed: number,
		how: {readonly run: number; readonly size: number; readonly wide: number}
	) {
		this.pen.strip(14, (point, t, index) => {
			this.pen.direction(jaw.from + t * jaw.round, point)
			point.scale(how.size * within(WARNING.white.ring, how.run) * within(jaw.wide, t)).add(tip)
			point.setTip(
				within(WARNING.white.ringWidth, how.run) *
					how.wide *
					Math.sin(Math.PI * lerp(0.03, 0.94, t ** 0.6)) *
					(0.8 + 0.4 * grain(seed, index))
			)
		})
	}
}
