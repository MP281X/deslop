// What the Doorman's door does to the ground when it lands flat: cracks that run out from its rim, stones that fly and
// lie, and dust along the ground. The broken paving itself is a drawn body.
import {Array, Number} from 'effect'

import {Recent} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Floor, Lies} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'
import type {Range} from './values.ts'

import type {WireEvent} from '#rules/frame.ts'
import {clamp, forRange, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const HALF = VALUES.cracks.half
const CRACKS = VALUES.cracks
const STONES = VALUES.cracks.stones

type Line = {readonly along: Readonly<Range>; readonly seed: number; readonly turns: number; readonly width: number}

class Break implements Lies {
	readonly at = new Vec()
	readonly ahead = new Vec()
	seed = 0
	start = -Infinity
	// How long it stays, and how much of it is mended.
	till = 0
	mended = 0

	mend(wall: number) {
		this.till = smaller(this.till, wall - this.start + VALUES.cracks.mends)
	}
}

// Once round the rim: where, and which way is out.
function rimAt(share: number) {
	const c = Math.cos(share * 2 * Math.PI)
	const s = Math.sin(share * 2 * Math.PI)
	const far = 1 / larger(Math.abs(c), Math.abs(s))
	const length = Math.hypot(c / HALF.long, s / HALF.wide)
	return {
		ahead: c * far * HALF.long,
		aside: s * far * HALF.wide,
		outAhead: c / HALF.long / length,
		outAside: s / HALF.wide / length
	}
}

export class Cracks implements FightEffect {
	private readonly breaks = new Recent(3, () => new Break())
	private readonly floor: Floor
	private readonly pen: Pen
	private readonly at = new Vec()
	constructor(kit: Kit) {
		this.floor = kit.floor
		this.pen = kit.pen
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'crack') return
		// The ground breaks in one place at a time.
		for (const one of this.breaks.all) one.mend(frame.wall)
		const one = this.breaks.next()
		one.at.put(event.x, event.y, event.z)
		one.ahead.put(event.dx, 0, event.dz).unit()
		one.seed = event.tick % 89
		one.start = frame.wall
		one.till = VALUES.cracks.stays
	}

	draw(frame: Picture) {
		const isAlone = !Array.some(frame.standing, one => VALUES.bodies[one.body.kind.name].shatters)
		for (const one of this.breaks.all) {
			if (isAlone) one.mend(frame.wall)
			const t = frame.wall - one.start
			if (t < one.till) {
				one.mended = clamp(Number.increment(t - one.till))
				this.broken(one, t, frame)
			}
		}
	}
	private broken(one: Break, t: number, frame: Picture) {
		forRange(0, CRACKS.count, i => {
			for (const line of CRACKS.lines) if (i % line.every === 0) this.crack(one, i, line, t)
		})
		forRange(0, CRACKS.stones.count, i => {
			this.stone(one, i, t)
		})
		if (t >= CRACKS.dust.lasts || frame.calm) return
		forRange(0, CRACKS.dust.count, i => {
			this.puff(one, i, t)
		})
	}

	// Out in a tenth of a second, with two or three knees; a branch leaves it half way.
	private crack(one: Break, i: number, line: Line, t: number) {
		const rim = rimAt((i + 0.7 * grain(one.seed, i)) / VALUES.cracks.count)
		const all = within(CRACKS.long, grain(Number.increment(one.seed), i))
		const go = smaller(1, t / CRACKS.out)
		const turn = grain(one.seed + 9, i) < 0.5 ? -line.turns : line.turns
		this.pen.choose(ink(MARK.line, DYE.ink), grain(one.seed + line.seed, i), CRACKS.lift)
		this.pen.fade(one.mended)
		this.pen.lie()
		this.pen.strip(7, (point, share, nth) => {
			const u = share * go
			const far = CRACKS.starts + (0.2 + all) * within(line.along, u)
			const off = (nth === 0 ? 0 : (grain(one.seed + 2, i * 7 + nth) - 0.5) * CRACKS.wanders) + turn * all * u
			const ahead = rim.ahead + rim.outAhead * far - rim.outAside * off
			point.set(this.floor.lay(one, ahead, rim.aside + rim.outAside * far + rim.outAhead * off, 0.02))
			const wide = line.width * (1 - 0.9 * share) * (nth === 0 ? 0.3 : 1)
			point.setTip(larger(wide, this.pen.wide(CRACKS.pixels, point)))
		})
	}

	// Up, over, down, and there it lies.
	private stone(one: Break, i: number, now: number) {
		const rim = rimAt((i + grain(one.seed + 3, i)) / STONES.count)
		const rises = within(STONES.up, grain(one.seed + 5, i))
		const t = smaller(now, rises / STONES.falls)
		this.at.set(this.floor.out(one, rim, within(STONES.speed, grain(one.seed + 4, i)) * t, 0))
		const ground = this.at.y + 0.015
		this.at.y += 0.03 + larger(0, rises * t - STONES.falls * t * t)
		const paint = ink(MARK.piece, STONES.dyes[i % STONES.dyes.length] ?? DYE.paper, DYE.ink)
		this.pen.choose(paint, grain(one.seed + 8, i), STONES.lift, STONES.outline)
		this.pen.fade(one.mended)
		this.floor.scrap(this.at, {
			ground,
			long: within(STONES.long, grain(one.seed + 6, i)),
			turned: t * within(STONES.turns, grain(one.seed + 7, i)) + i,
			way: i,
			widths: STONES.widths
		})
	}

	// Short dry pulls low over the ground, away from the door.
	private puff(one: Break, i: number, t: number) {
		this.floor.puff(one, rimAt((i + grain(one.seed + 10, i)) / CRACKS.dust.count), CRACKS.dust, {
			bends: 2,
			far: grain(one.seed + 11, i),
			paint: ink(MARK.brush, CRACKS.dust.dyes[i % CRACKS.dust.dyes.length] ?? DYE.ink),
			rise: within(CRACKS.dust.rise, grain(one.seed + 12, i)),
			seed: grain(one.seed + 13, i),
			t,
			width: CRACKS.dust.width
		})
	}
}
