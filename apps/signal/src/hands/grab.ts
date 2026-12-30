import {Number, Option} from 'effect'

import type {Aim, Aimed, Sighting} from './aim.ts'
import type {Grip} from './chalk.ts'
import type {Edges} from './glass.ts'
import type {Lens} from './lens.ts'
import type {Dot, Strokes} from './strokes.ts'

// The sign on what the hook would take, and the grip under the thumb that throws it. Either place takes the touch.
import {Ink} from '#menu/ink.ts'
import {hand} from '#menu/settings.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import type {Vec} from '#rules/vector.ts'
import {RINGS} from '#rules/wire.ts'

const TOUCH = 64
// Milliseconds a press waits for the throw to become possible again.
const WAITS = 1200
// Points from tip to tail.
const LONG = 34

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

	// The brush points along the throw. Keep the seal at the target end even when the stroke reverses.
	sign(me: Fighter, page: {readonly lens: Lens; readonly strokes: Strokes}) {
		return Option.map(this.aimed, mark => {
			const at = page.lens.project(mark.at)
			const own = page.lens.project(me.rig.chest.at, {absolute: true})
			const dx = at.x - own.x
			const dy = at.y - own.y
			// When projections coincide, aim up over the hood rather than following subpixel motion.
			const rise = distance(own, at) < 3 ? -3 : dy
			const span = larger(1, Math.hypot(dx, rise))
			const way = {x: dx / span, y: rise / span}
			const metre = page.lens.metre(at.far)
			// Sweep over the head rather than flipping sides as the camera crosses a fighter.
			const side = clamp(dx / 72, -1, 1)
			const ring = mark.who >= RINGS
			const offset = ring ? clamp(metre * 0.5 + LONG / 2, 31, 60) : clamp(metre * 0.7, 36, 60)
			const clearance = smaller(122, page.lens.metre(own.far) * 0.8 + 26)
			// A ring normally points back along the sightline. Near the hood, slip to its outside instead.
			const beside = ring
				? clamp((clearance + offset - Math.abs(dx)) / offset, 0, 1) * clamp((dy + clearance + offset) / offset, 0, 1)
				: 1
			const x = clamp(
				at.x + (side * beside - way.x * (1 - beside)) * offset,
				page.lens.left + 24,
				page.lens.wide - page.lens.right - 24
			)
			const above = clamp((clearance - Math.abs(x - own.x)) / 36, 0, 1)
			const y = at.y - (ring ? way.y : 1 - Math.abs(side)) * offset
			const mid = {x, y: larger(page.lens.top + 26, y - above * larger(0, y - own.y + clearance))}
			const to = mark.comes ? {x: -way.x, y: -way.y} : way
			page.strokes.add({
				alpha: 1,
				by: {x: mid.x - to.y * 12, y: mid.y + to.x * 12},
				end: 1,
				from: {x: mid.x - (to.x * LONG) / 2, y: mid.y - (to.y * LONG) / 2},
				half: 4,
				ink: mark.comes ? Ink.Teal : Ink.Red,
				rim: 0.85,
				seed: 0,
				start: 0,
				tear: -1,
				to: {x: mid.x + (to.x * LONG) / 2, y: mid.y + (to.y * LONG) / 2}
			})
			this.target = Option.some(at)
			const turn = clamp((x + 50 + page.lens.right - page.lens.wide) / 26, 0, 1) * (Math.PI / 2)
			return {x: x + 36 * Math.cos(turn), y: mid.y + 36 * Math.sin(turn)} satisfies Dot
		})
	}
}
