import {Array, Number, Option, pipe} from 'effect'

import type {Aim, Aimed, Sighting} from './aim.ts'
import type {Grip} from './chalk.ts'
import type {Edges} from './glass.ts'
import type {Lens} from './lens.ts'
import {Ink} from './strokes.ts'
import type {Dot, Strokes} from './strokes.ts'
import type {Standing} from './subject.ts'

// The sign on what the hook would take, and the grip under the thumb that throws it. Either place takes the touch.
import {dyesOf} from '#figure/dyes.ts'
import {hand} from '#menu/settings.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import type {Vec} from '#rules/vector.ts'
import {RINGS} from '#rules/wire.ts'

const TOUCH = 64
// Milliseconds a press waits for the throw to become possible again.
const WAITS = 1200
// Points from tip to tail of the arrow, and of each half of its head.
const LONG = 28
const HEAD = 13
export const GrabHit = {Button: 1, None: 0, Target: 2} as const
function low(height: number) {
	return smaller(340, height * 0.46)
}

function distance(a: Dot, b: Dot) {
	return Math.hypot(a.x - b.x, a.y - b.y)
}

// Do not point at anything hidden behind a thumb, the life bar or the frame.
export function visible(lens: Lens, point: Vec, options: {readonly kept: boolean; readonly quiet: boolean}) {
	const at = lens.project(point)
	const k = options.kept ? 12 : 0
	const corner =
		!options.quiet && !Number.between(at.x, {maximum: lens.wide - lens.right - 200, minimum: lens.left + 200})
	return (
		at.far >= 0.3 &&
		at.x > lens.left + 44 - k &&
		at.x < lens.wide - lens.right - 44 + k &&
		at.y > lens.top + (at.x < lens.left + lens.life + 40 ? 56 : 28) - k &&
		at.y < lens.high - (corner ? low(lens.high) + 22 : 90) + k
	)
}

// A friend's in the colours of his cloak, an enemy's red, a ring's like chalk.
function inksOf(who: number, standing: readonly Standing[]) {
	if (who >= RINGS) return {main: Ink.Bone, trim: Ink.Bone}
	return pipe(
		standing,
		Array.findFirst(one => one.nth === Number.increment(who)),
		Option.flatMap(one => dyesOf(one.colour)),
		Option.getOrElse(() => ({main: Ink.Red, trim: Ink.Red}))
	)
}

function arrow(strokes: Strokes, tip: Dot, way: Dot, ink: {readonly main: number; readonly trim: number}) {
	function line(from: Dot, half: number, seed: number) {
		strokes.add({
			alpha: 0.96,
			by: {x: (from.x + tip.x) * 0.5, y: (from.y + tip.y) * 0.5},
			end: 1,
			from,
			half,
			ink: seed === 1 ? ink.trim : ink.main,
			rim: 2.2,
			seed,
			start: 0,
			tear: 0.6,
			to: tip
		})
	}
	line({x: tip.x - way.x * LONG, y: tip.y - way.y * LONG}, 2.6, 1)
	for (const side of [-1, 1]) {
		line(
			{x: tip.x - (way.x + side * way.y * 0.75) * HEAD, y: tip.y - (way.y - side * way.x * 0.75) * HEAD},
			3.2,
			side + 3
		)
	}
}

export class Grab {
	held = false
	dry = false
	private aim = Option.none<Aim>()
	private aimed = Option.none<Aimed>()
	private readonly edges: () => Edges
	private last = Option.none<Aimed>()
	private request = Option.none<{readonly mark: Aimed; readonly start: number}>()
	private seenAt = -1e9
	private target = Option.none<Dot>()
	private down = Option.none<Aimed>()

	constructor(edges: () => Edges) {
		this.edges = edges
	}

	get place() {
		const edges = this.edges()
		return {x: hand.left ? edges.left + 74 : edges.wide - edges.right - 74, y: edges.high - low(edges.high) - 64}
	}

	private seen() {
		return performance.now() - this.seenAt < 200 ? this.last : this.aimed
	}
	touch(at: Dot) {
		const mark = this.seen()
		if (distance(at, this.place) <= TOUCH) {
			this.down = mark
			this.held = true
			return GrabHit.Button
		}
		if (Option.isSome(mark) && Option.exists(this.target, one => distance(one, at) <= TOUCH)) {
			this.down = mark
			return GrabHit.Target
		}
		return GrabHit.None
	}
	press() {
		const mark = Option.orElse(this.down, () => this.seen())
		this.held = true
		this.dry = Option.isNone(mark)
		const start = performance.now()
		this.request = Option.map(mark, one => ({mark: one, start}))
		return this.retry(start)
	}
	retry(at: number) {
		return Option.flatMap(this.request, one => {
			const takes = Option.exists(this.aim, aim => aim.takes(one.mark))
			if (takes || at - one.start > WAITS) {
				this.request = Option.none()
				this.dry = !takes
			}
			return takes ? Option.some(one.mark.who) : Option.none<number>()
		})
	}
	leave() {
		this.down = Option.none()
		this.held = false
	}
	clear() {
		this.leave()
		this.request = Option.none()
		this.aimed = Option.none()
		this.last = Option.none()
		this.target = Option.none()
	}
	see(me: Fighter, aim: Aim, from: Sighting) {
		if (me.dead || !Option.contains(this.aim, aim)) this.clear()
		this.aim = Option.some(aim)
		this.aimed = aim.find(from)
		if (Option.isSome(this.aimed)) {
			this.last = this.aimed
			this.seenAt = performance.now()
		}
	}

	button(me: Fighter, options: {readonly quiet: boolean}) {
		return !options.quiet && (Option.isSome(this.aimed) || me.hook.taut)
			? Option.some<Grip>({angle: -0.35, at: this.place, held: this.held})
			: Option.none<Grip>()
	}

	// Beside whom the hook would take, on the side away from him so that his own body never covers it, and under a ring: an
	// arrow to him if it comes, away from him if he goes. Where the key belongs.
	sign(me: Fighter, page: {readonly lens: Lens; readonly standing: readonly Standing[]; readonly strokes: Strokes}) {
		return Option.map(this.aimed, mark => {
			const at = page.lens.project(mark.at)
			const own = page.lens.project(me.rig.chest.at, {absolute: true})
			const far = larger(1, distance(own, at))
			const way = {x: (own.x - at.x) / far, y: (own.y - at.y) / far}
			const metre = page.lens.metre(at.far)
			const side = at.x < own.x ? -1 : 1
			const mid =
				mark.who < RINGS
					? {
							x: clamp(
								own.x +
									side *
										larger(
											Math.abs(at.x - own.x) + clamp(metre * 0.7, 30, 80),
											smaller(110, page.lens.metre(own.far) * 0.7 + 14)
										),
								page.lens.left + 30,
								page.lens.wide - page.lens.right - 30
							),
							y: at.y
						}
					: {
							x: at.x + way.x * (clamp(metre * 0.5, 14, 70) + LONG / 2),
							y: at.y + way.y * (clamp(metre * 0.5, 14, 70) + LONG / 2)
						}
			const to = mark.comes ? way : {x: -way.x, y: -way.y}
			arrow(
				page.strokes,
				{x: mid.x + (to.x * LONG) / 2, y: mid.y + (to.y * LONG) / 2},
				to,
				inksOf(mark.who, page.standing)
			)
			this.target = Option.some(at)
			return {x: mid.x + side * 34, y: mid.y} satisfies Dot
		})
	}
}
