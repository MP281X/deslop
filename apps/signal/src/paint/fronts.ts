// The two blows that run over the ground, drawn exactly where they strike: broken water that breaks out from under one
// boss, and a scratched ring that closes round the other and leaves one way out.
import {Array, Function, HashSet, Number, Option, pipe} from 'effect'

import {PerBody} from './effect.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import {Relief} from './floor.ts'
import {MARK, Point, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import type {Standing} from '#hands/subject.ts'
import {BREAK, GAP, frontRadius, throughGap} from '#rules/keeper-strikes.ts'
import {clamp, forRange, larger, lerp, smaller, smooth, wrap} from '#rules/math.ts'
import type {Motion} from '#rules/motion.ts'

const COLUMNS = 96
// Each patch of ground stays dangerous for so long.
const STAYS = 0.1

const FRONT = VALUES.front
const RUNNELS = VALUES.front.runnels
const SCRATCH = VALUES.front.scratch
const WAY = VALUES.front.gap
const MOVES = HashSet.make('breakwater', 'close')

export type Span = {readonly from: number; readonly to: number}

// What of the ground it strikes at a moment: from where to where out of its middle, where its crest is, which way it
// runs, and the furthest it ever is.
type Struck = {
	readonly inner: number
	readonly lead: number
	readonly outer: number
	readonly speed: number
	readonly way: number
	readonly widest: number
}
export function struckBy(move: Motion, time: number) {
	const begins = frontRadius(move, move.touch)
	const ends = frontRadius(move, move.bite[1] - STAYS)
	const widest = larger(begins, ends)
	const lead = frontRadius(move, time)
	const trail = frontRadius(move, time - STAYS)
	return {
		inner: clamp(smaller(lead, trail), 0, widest),
		lead,
		outer: clamp(larger(lead, trail), 0, widest),
		speed: Math.abs(lead - trail) / STAYS,
		way: begins < ends ? 1 : -1,
		widest
	} satisfies Struck
}

// All round, or all but the way out. A whole one begins behind him.
export function spanOf(way: number, yaw: number): Span {
	return way > 0
		? {from: yaw + Math.PI, to: yaw + 3 * Math.PI}
		: {from: yaw + GAP + BREAK, to: yaw + GAP - BREAK + 2 * Math.PI}
}

export class Fronts implements FightEffect {
	private readonly pen: Pen
	private readonly reliefs: PerBody<Relief>
	private readonly corner = new Point()
	constructor(kit: Kit) {
		this.pen = kit.pen
		this.reliefs = new PerBody(() => new Relief(kit.floor))
	}

	draw(frame: Picture) {
		for (const one of frame.standing) {
			if (
				HashSet.has(MOVES, one.body.act.name) &&
				!one.body.dead &&
				one.body.act.t < one.body.act.def.bite[1] &&
				one.body.place.distance(this.pen.eye) < FRONT.far
			) {
				this.front(one, frame)
			}
		}
	}

	private front(one: Standing, frame: Picture) {
		const move: Motion = one.body.act.def
		const t: number = one.body.act.t
		const relief = this.reliefs.of(one.body)
		relief.settle(one.body.place)
		const struck = struckBy(move, t)
		const span = spanOf(struck.way, one.body.yaw)
		const seed = grain(one.body.mark, 5)
		if (struck.way > 0) {
			if (t < move.touch) this.runnels(relief, clamp(t / move.touch), seed)
		} else {
			this.scratch(relief, span, struck, {seed, t, turns: t < move.track, until: move.touch})
			this.wayOut(relief, span, struck, {drawn: clamp(t / (move.touch * SCRATCH.round)), seed})
		}
		if (struck.outer - struck.inner > 0.02) {
			const self = Array.findFirst(frame.standing, by => by.nth === 0 && !by.body.dead)
			this.run(relief, span, struck, {seed, self, yaw: one.body.yaw})
		}
	}

	// From behind to its crest it covers what it strikes, and the crest leans back over that.
	private run(
		relief: Relief,
		span: Span,
		struck: Struck,
		how: {readonly seed: number; readonly self: Option.Option<Standing>; readonly yaw: number}
	) {
		if (!this.pen.room(3 * Number.increment(COLUMNS), 12 * COLUMNS)) return
		const [tail, head] = struck.way > 0 ? [struck.inner, struck.outer] : [struck.outer, struck.inner]
		// At the end of its way the crest has broken, and only what lies behind it still strikes.
		const stands = head === struck.lead ? smooth(Math.abs(tail - head), 0, 0.4) : 0
		// It stands up before whoever plays here, just before it is there: then he jumps.
		const rises = pipe(
			how.self,
			Option.map(self => {
				const x = self.at.x - relief.at.x
				const z = self.at.z - relief.at.z
				const far = Math.hypot(x, z)
				return {far, his: Math.atan2(x, z), left: ((far - struck.lead) * struck.way) / struck.speed, x, z}
			}),
			Option.filter(
				one =>
					Number.between(one.left, {maximum: FRONT.rises.within, minimum: 0}) &&
					one.far <= struck.widest &&
					(struck.way > 0 || !throughGap(one.x, one.z, how.yaw))
			),
			Option.match({
				onNone: () => Function.constant(0),
				onSome: one => (angle: number) =>
					(1 - one.left / FRONT.rises.within) *
					(1 - smooth(Math.abs(wrap(angle - one.his)) * one.far, 0, FRONT.rises.over))
			})
		)
		this.pen.choose(ink(MARK.front, DYE.red, DYE.wine), how.seed, FRONT.lift, struck.way > 0 ? 0 : 1)
		forRange(0, Number.increment(COLUMNS), i => {
			const angle = lerp(span.from, span.to, i / COLUMNS)
			const hot = rises(angle)
			const u = angle * struck.widest
			const k = this.pen.count
			this.put(relief, angle, {far: tail, hot, up: 0.02}, [u, 0])
			this.put(relief, angle, {far: head, hot, up: 0.03}, [u, 1])
			const up = 0.03 + (FRONT.crest + FRONT.rises.by * hot) * stands
			this.put(relief, angle, {far: larger(0, head - struck.way * FRONT.leans * stands), hot, up}, [u, 2])
			if (i === 0) return
			for (const at of [k, Number.increment(k)]) {
				this.pen.triangle(at - 3, at - 2, at)
				this.pen.triangle(at - 2, Number.increment(at), at)
			}
		})
	}
	private put(
		relief: Relief,
		angle: number,
		at: {readonly far: number; readonly hot: number; readonly up: number},
		uv: readonly [number, number]
	) {
		relief.lay(angle, at.far, at.up, this.corner)
		this.corner.setTip(0, at.hot)
		this.pen.corner(this.corner, uv[0], uv[1], at.far)
	}

	// Water gathers under him from all sides, and is there when he strikes.
	private runnels(relief: Relief, share: number, seed: number) {
		forRange(0, RUNNELS.count, nth => {
			const from = within(RUNNELS.far, grain(seed, nth))
			const angle = ((nth + 0.7 * grain(seed + 3, nth)) / RUNNELS.count) * 2 * Math.PI
			const head = lerp(from, RUNNELS.near, share ** 1.6)
			const tail = lerp(from, head, smooth(share, 0.45, 1) * 0.6)
			this.pen.choose(ink(MARK.brush, DYE.shade, DYE.ink), grain(seed + 2, nth), RUNNELS.lift)
			this.pen.lie()
			this.pen.strip(RUNNELS.points, (point, u) => {
				const far = lerp(tail, head, u)
				const strays = Math.sin(far * 3.1 + nth * 2.3) * RUNNELS.wanders
				relief.lay(angle + strays / larger(1, far), far, 0.02, point)
				const width = larger(RUNNELS.width, this.pen.wide(RUNNELS.pixels, point)) * (0.35 + 0.9 * share)
				point.setTip(width * Math.sin(Math.PI * lerp(0.08, 0.86, u)), 0.3 * (1 - u))
			})
		})
	}

	// The red line shows once it turns no further; until then all of it is ink that goes round with it.
	private scratch(
		relief: Relief,
		span: Span,
		struck: Struck,
		how: {readonly seed: number; readonly t: number; readonly turns: boolean; readonly until: number}
	) {
		const share = smooth(how.t, 0, how.until * SCRATCH.round)
		if (share < 0.02) return
		const gone = larger(0, how.t - how.until)
		Array.forEach(SCRATCH.lines, (line, nth) => {
			if (gone > 0 && line.dye === DYE.red) return
			const dye = how.turns ? DYE.ink : line.dye
			this.pen.choose(ink(MARK.brush, dye, dye === DYE.red ? DYE.wine : DYE.ink), how.seed + nth * 0.19, SCRATCH.lift)
			this.pen.fade(smaller(1, gone * 1.4))
			this.pen.lie()
			this.pen.strip(COLUMNS, (point, u) => {
				const angle = lerp(span.from, span.to, u * share)
				const shake = 0.05 * Math.sin(angle * 9.7 + nth * 2) + 0.03 * Math.sin(angle * 23 - nth)
				relief.lay(angle, struck.widest + line.out + shake, 0.025, point)
				const tip = smaller(1, smaller(u, 1 - u) * 18)
				point.setTip(larger(line.width, this.pen.wide(SCRATCH.pixels, point)) * tip + 0.001)
			})
		})
	}

	// Both sides of the way out, as far as it has closed, and bent open at their outer ends.
	private wayOut(relief: Relief, span: Span, struck: Struck, how: {readonly drawn: number; readonly seed: number}) {
		const outer = struck.widest + 0.3
		const inner = larger(WAY.inside, smaller(struck.widest - WAY.long * how.drawn, struck.lead - 0.4))
		for (const side of [-1, 1]) {
			const angle = side > 0 ? span.from : span.to
			this.pen.choose(ink(MARK.brush, DYE.ink), how.seed + side * 0.23, WAY.lift)
			this.pen.lie()
			this.pen.strip(WAY.points, (point, u) => {
				const far = lerp(inner, outer, u)
				relief.lay(angle + (side * WAY.hook * u ** 4) / far, far, 0.03, point)
				const width = larger(WAY.width, this.pen.wide(WAY.pixels, point)) * how.drawn
				point.setTip(width * Math.sin(Math.PI * lerp(0.05, 0.8, u)) + 0.001)
			})
		}
	}
}
