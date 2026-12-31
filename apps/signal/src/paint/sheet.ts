// The sheet that drops: its shadow is exactly the ground that is hit. It stands from the leap on and fills with ink until
// he lies; then the air goes out from under the hem. And the slip of paper a blade cuts beside him when he stands edge on.
import {Array, Number, Option} from 'effect'

import {Recent, standingAt} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Embers} from './embers.ts'
import type {Floor, Lies} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import type {Standing} from '#hands/subject.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, forRange, larger, lerp} from '#rules/math.ts'
import {FLAT} from '#rules/swing.ts'
import {Vec} from '#rules/vector.ts'

const SPARKS = VALUES.sheet.sparks
const SHEET = VALUES.sheet
const SLIP = VALUES.sheet.slip

const LONG = Math.hypot(FLAT.before - FLAT.behind, FLAT.wide - FLAT.narrow)
const SLANT = (FLAT.wide - FLAT.narrow) / LONG
const SQUARE = (FLAT.before - FLAT.behind) / LONG
// Its four hems: from where to where, ahead of its middle and beside it, and which way is out.
const HEMS = [
	{from: [FLAT.before, -FLAT.narrow], out: [1, 0], to: [FLAT.before, FLAT.narrow]},
	{from: [FLAT.before, FLAT.narrow], out: [SLANT, SQUARE], to: [FLAT.behind, FLAT.wide]},
	{from: [FLAT.behind, FLAT.wide], out: [-1, 0], to: [FLAT.behind, -FLAT.wide]},
	{from: [FLAT.behind, -FLAT.wide], out: [SLANT, -SQUARE], to: [FLAT.before, -FLAT.narrow]}
] as const

class Place implements Lies {
	readonly at = new Vec()
	readonly ahead = new Vec()
	seed = 0
	start = -Infinity
	turn(yaw: number) {
		this.ahead.put(Math.sin(yaw), 0, Math.cos(yaw))
	}
}
class Slip extends Place {
	readonly cut = new Vec()
}

function hemAt(nth: number, along: number) {
	const hem = HEMS[nth % 4] ?? HEMS[0]
	const [outAhead, outAside] = hem.out
	return {ahead: lerp(hem.from[0], hem.to[0], along), aside: lerp(hem.from[1], hem.to[1], along), outAhead, outAside}
}

export class Sheet implements FightEffect {
	private readonly embers: Embers
	private readonly floor: Floor
	private readonly pen: Pen
	private readonly drops = new Recent(4, () => new Place())
	private readonly slips = new Recent(16, () => new Slip())
	private readonly below = new Place()
	private readonly at = new Vec()
	private readonly way = new Vec()
	constructor(kit: Kit) {
		this.embers = kit.embers
		this.floor = kit.floor
		this.pen = kit.pen
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n === 'flop') {
			Option.map(standingAt(frame, event.source), one => {
				this.drop(event, one, frame)
			})
		} else if (event.n === 'through') {
			Option.map(standingAt(frame, event.target), one => {
				const slip = this.slips.next()
				slip.at.put(one.at.x, one.at.y, one.at.z)
				slip.cut.put(event.x, event.y, event.z)
				slip.seed = event.tick % 89
				slip.start = frame.wall
			})
		}
	}
	private drop(event: WireEvent, one: Standing, frame: Picture) {
		const drop = this.drops.next()
		drop.at.put(event.x, one.at.y, event.z)
		drop.turn(one.body.tear.lies)
		drop.seed = event.tick % 89
		drop.start = frame.wall
		if (frame.calm) return
		forRange(0, SPARKS.count, i => {
			const rim = hemAt(i, grain(drop.seed, i))
			const out = within(SPARKS.speed, grain(Number.increment(drop.seed), i))
			this.way
				.put(
					drop.ahead.x * rim.outAhead + drop.ahead.z * rim.outAside,
					0,
					drop.ahead.z * rim.outAhead - drop.ahead.x * rim.outAside
				)
				.scale(out)
			this.way.y = within(SPARKS.up, grain(drop.seed + 2, i))
			this.at.set(this.floor.out(drop, rim, 0, 0.08))
			this.embers.fly(this.at, this.way, frame.wall, within(SPARKS.life, grain(drop.seed + 3, i)))
		})
	}

	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (VALUES.bodies[one.body.kind.name].shadow && !one.body.dead) this.shadow(one)
		}
		for (const slip of this.slips.all) {
			const t = frame.wall - slip.start
			if (t < VALUES.sheet.slip.lasts) this.slip(slip, t)
		}
		for (const drop of this.drops.all) {
			const t = frame.wall - drop.start
			if (t < VALUES.sheet.burst.lasts) this.burst(drop, t)
		}
	}

	private shadow(one: Standing) {
		const lands: number = one.body.act.def.soars.lands
		const t: number = one.body.act.t
		if (lands === Infinity || t >= lands || t < 0.05) return
		this.below.at.set(one.body.tear.fall)
		this.below.at.y = one.body.place.y
		this.below.turn(one.body.tear.lies)
		const share = clamp((t - SHEET.shade.starts) / (lands - SHEET.shade.starts))
		// First a few blots, then the whole shade; the street stays visible in it, and he comes down over it.
		if (t < lands - SHEET.shade.ends) {
			this.pen.choose(ink(MARK.shade, DYE.ink), 0.37, SHEET.shade.lift)
			this.pen.fade(SHEET.shade.wear * (1 - share) ** 1.2)
			this.pen.sheet(8, (u, v) => {
				const along = Number.increment(u) / 2
				const ahead = lerp(FLAT.behind, FLAT.before, along)
				return this.floor.lay(this.below, ahead, v * lerp(FLAT.wide, FLAT.narrow, along), 0.02)
			})
		}
		Array.forEach(HEMS, (hem, nth) => {
			this.pen.choose(ink(MARK.line, DYE.red), 0.4 + nth * 0.17, SHEET.hem.lift)
			this.pen.fade(within(SHEET.hem.wear, share))
			this.pen.lie()
			this.pen.strip(26, (point, u, i) => {
				const inside = within(SHEET.hem.inside, i % 25 === 0 ? 0 : grain(nth + 3, i) ** 2)
				const ahead = lerp(hem.from[0], hem.to[0], u) - hem.out[0] * inside
				point.set(this.floor.lay(this.below, ahead, lerp(hem.from[1], hem.to[1], u) - hem.out[1] * inside, 0.035))
				point.setTip(clamp(this.pen.wide(SHEET.hem.pixels, point), SHEET.hem.width.from, SHEET.hem.width.to))
			})
		})
	}

	private burst(drop: Place, t: number) {
		forRange(0, SHEET.burst.count, i => {
			const rises = i % 3 === 0
			this.floor.puff(drop, hemAt(i, grain(drop.seed, i)), SHEET.burst, {
				bends: 1,
				far: grain(drop.seed + 5, i),
				paint: ink(rises ? MARK.line : MARK.brush, SHEET.burst.dyes[i % SHEET.burst.dyes.length] ?? DYE.ink),
				rise: rises ? SHEET.burst.rise : 0,
				seed: grain(drop.seed, i),
				t,
				width: rises ? SHEET.burst.widthUp : SHEET.burst.width
			})
		})
	}

	private slip(slip: Slip, t: number) {
		if (t < SLIP.line.lasts) {
			this.pen.choose(ink(MARK.line, DYE.white), 0.3, SLIP.line.lift)
			this.pen.strip(8, (point, u) => {
				point.put(
					lerp(slip.at.x, slip.cut.x, 0.3),
					slip.at.y + lerp(SLIP.line.low, SLIP.line.high, u),
					lerp(slip.at.z, slip.cut.z, 0.3)
				)
				point.setTip(
					(t < SLIP.bright ? SLIP.line.wide : SLIP.line.thin) * Math.sin(Math.PI * lerp(0.06, 0.94, u)) + 0.001
				)
			})
		}
		forRange(0, SLIP.count, i => {
			const way = 2 * Math.PI * grain(slip.seed, i)
			const out = within(SLIP.speed, grain(Number.increment(slip.seed), i)) * t * (1 - 0.5 * t)
			const y = slip.cut.y + within(SLIP.up, grain(slip.seed + 2, i)) * t - SLIP.falls * t * t
			this.at.put(slip.cut.x + Math.cos(way) * out, larger(slip.at.y + 0.03, y), slip.cut.z + Math.sin(way) * out)
			this.pen.choose(
				ink(MARK.piece, DYE.paper, i % 3 === 0 ? DYE.wine : DYE.paper),
				grain(slip.seed + 5, i),
				SLIP.lift,
				SLIP.outline
			)
			this.pen.fade(clamp((t - SLIP.fades) / (SLIP.lasts - SLIP.fades)) * 0.9)
			this.floor.scrap(this.at, {
				ground: slip.at.y + 0.02,
				long: within(SLIP.long, grain(slip.seed + 3, i)),
				turned: t * within(SLIP.turns, grain(slip.seed + 4, i)) + way,
				way,
				widths: SLIP.widths
			})
		})
	}
}
