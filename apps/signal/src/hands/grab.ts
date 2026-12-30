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
import {clamp, larger, smaller, wrap} from '#rules/math.ts'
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
	private signed = -1
	private bearing = 0
	private flank = 1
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
		if (Option.isNone(this.aimed)) this.signed = -1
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
			// A lock crossing the centre keeps its flank. At coincident projections there is
			// no meaningful bearing: keep the last one and limit the turn on departure.
			const span = distance(own, at)
			const angle = Math.atan2(dy, dx)
			if (this.signed !== mark.who) {
				this.signed = mark.who
				this.flank = dx < -24 ? -1 : 1
				this.bearing = span < 8 ? -Math.PI / 2 : angle
			} else if (span >= 8) {
				this.bearing += clamp(wrap(angle - this.bearing), -0.22, 0.22)
			}
			const way = {x: Math.cos(this.bearing), y: Math.sin(this.bearing)}
			const metre = page.lens.metre(at.far)
			const ring = mark.who >= RINGS
			// On a hold the seal touches the stone he would grip. Before somebody it stays clear of the body.
			const offset = ring ? LONG / 2 + 3 : clamp(metre * 0.7, 44, 80)
			const head = page.lens.project(me.rig.head.at, {absolute: true})
			const scale = page.lens.metre(head.far)
			const clearance = smaller(134, scale * 0.42 + 36)
			// Pass above the actual hood, including in the close camera.
			const top = head.y - scale * 0.31 - 32
			const beside = ring
				? clamp((clearance + offset - Math.abs(dx)) / offset, 0, 1) * clamp((at.y - top + offset) / offset, 0, 1)
				: 1
			const side = ring ? clamp(dx / 72, -1, 1) : this.flank
			const x = clamp(
				at.x + (side * beside - way.x * (1 - beside)) * offset,
				page.lens.left + 28,
				page.lens.wide - page.lens.right - 28
			)
			const above = clamp((clearance + 30 - Math.abs(x - head.x)) / 30, 0, 1)
			const y = at.y - (ring ? way.y * offset : 0)
			const mid = {x, y: larger(page.lens.top + 28, y - above * larger(0, y - top))}
			const to = mark.comes ? {x: -way.x, y: -way.y} : way
			page.strokes.add({
				alpha: 1,
				by: {x: mid.x - to.y * 12, y: mid.y + to.x * 12},
				end: 1,
				from: {x: mid.x - (to.x * LONG) / 2, y: mid.y - (to.y * LONG) / 2},
				half: 5.5,
				ink: mark.comes ? Ink.Teal : Ink.Red,
				rim: 1,
				seed: 0,
				start: 0,
				tear: -1,
				to: {x: mid.x + (to.x * LONG) / 2, y: mid.y + (to.y * LONG) / 2}
			})
			this.target = Option.some(at)
			const turn = clamp((x + 70 + page.lens.right - page.lens.wide) / 42, 0, 1) * (Math.PI / 2)
			return {x: x + 46 * Math.cos(turn), y: mid.y + 46 * Math.sin(turn)} satisfies Dot
		})
	}
}
