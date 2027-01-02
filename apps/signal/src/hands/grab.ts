import {Number, Option} from 'effect'

import type {Aim, Aimed, Sighting} from './aim.ts'
import type {Grip} from './chalk.ts'
import {feel} from './feel.ts'
import {isWithin, lowOf, zonesOf} from './glass.ts'
import type {Edges} from './glass.ts'
import type {Lens} from './lens.ts'
import type {Dot, Strokes} from './strokes.ts'

// The sign on what the hook would take, and the grip under the thumb that throws it. Either place takes the touch.
import {Ink} from '#menu/ink.ts'
import {hand} from '#menu/settings.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller, wrap} from '#rules/math.ts'
import type {Vec} from '#rules/vector.ts'
import {LAND} from '#rules/wire.ts'

// Points from tip to tail.
const LONG = 34

export const GrabHit = {Button: 1, None: 0, Target: 2} as const

function distance(a: Dot, b: Dot) {
	return Math.hypot(a.x - b.x, a.y - b.y)
}

// Over the picture a hold still counts: its sign waits at the edge.
function within(lens: Lens, point: Vec) {
	const at = lens.project(point)
	return at.far > 1 && at.y > -lens.high * 0.6 ? {...at, y: larger(at.y, lens.top + 60)} : at
}

// Do not point at anything hidden behind a thumb, the life bar or the frame.
export function isClear(lens: Lens, point: Vec, options: {readonly kept: boolean; readonly quiet: boolean}) {
	const at = within(lens, point)
	const k = options.kept ? 12 : 0
	const corner =
		!options.quiet && !Number.between(at.x, {maximum: lens.wide - lens.right - 200, minimum: lens.left + 200})
	return (
		at.far >= 0.3 &&
		at.x > lens.left + 44 - k &&
		at.x < lens.wide - lens.right - 44 + k &&
		at.y > lens.top + (at.x < lens.left + lens.life + 40 ? 56 : 28) - k &&
		at.y < lens.high - (corner ? lowOf(lens.high) + 22 : 90) + k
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
	// Whether the thumb was lifted before the rope could be thrown.
	private tapped = false

	constructor(edges: () => Edges) {
		this.edges = edges
	}

	get place() {
		const edges = this.edges()
		return {x: hand.left ? edges.left + 74 : edges.wide - edges.right - 74, y: edges.high - lowOf(edges.high) - 64}
	}

	private seen() {
		return performance.now() - this.seenAt < 200 ? this.last : this.aimed
	}
	// Where no button is drawn there is none.
	private draws(mark: Option.Option<Aimed>) {
		return Option.isSome(mark) || Option.exists(this.aim, aim => aim.me.hook.taut)
	}
	touch(at: Dot) {
		const mark = this.seen()
		if (this.draws(mark) && distance(at, this.place) <= feel.hook.touch) {
			this.down = mark
			this.held = true
			return GrabHit.Button
		}
		// However near its sign is, the corner that fights only fights.
		if (
			Option.isSome(mark) &&
			!isWithin(zonesOf(this.edges(), {leftHand: hand.left}).fight, at) &&
			Option.exists(this.target, one => distance(one, at) <= feel.hook.touch)
		) {
			this.down = mark
			return GrabHit.Target
		}
		return GrabHit.None
	}
	press() {
		const mark = Option.orElse(this.down, () => this.seen())
		this.held = true
		this.tapped = false
		this.dry = Option.isNone(mark)
		const start = performance.now()
		this.request = Option.map(mark, one => ({mark: one, start}))
		return this.retry(start)
	}
	retry(at: number) {
		return Option.flatMap(this.request, one => {
			const takes = Option.exists(this.aim, aim => aim.takes(one.mark))
			if (takes || at - one.start > feel.hook.waits) {
				this.request = Option.none()
				this.dry = !takes
			}
			return takes ? Option.some({mark: one.mark, tapped: this.tapped}) : Option.none()
		})
	}
	// Lifted: true if the rope is out, or the throw that still waits is now a tap. A thumb taken away, or one that flicks,
	// no longer asks for it.
	lifts(options: {readonly asks: boolean}) {
		this.leave()
		if (!options.asks) this.request = Option.none()
		this.tapped = Option.isSome(this.request)
		return !this.tapped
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

	// He hangs on it with no thumb there: the word that let go was lost, or the page looked away.
	get dangles() {
		return !this.held && Option.exists(this.aim, aim => aim.me.hook.swings && !aim.me.hook.rope.lets)
	}

	button(me: Fighter, options: {readonly quiet: boolean}) {
		return !options.quiet && (Option.isSome(this.aimed) || me.hook.taut)
			? Option.some<Grip>({angle: -0.35, at: this.place, held: this.held})
			: Option.none<Grip>()
	}

	// The brush points along the throw. Keep the seal at the target end even when the stroke reverses.
	sign(me: Fighter, page: {readonly lens: Lens; readonly strokes: Strokes}) {
		return Option.map(this.aimed, mark => {
			const seen = page.lens.project(mark.at)
			const at = {...seen, y: larger(seen.y, page.lens.top + 44)}
			this.target = Option.some(at)
			if (mark.eye) {
				// A pair of teal brush hooks large enough to see around a thumb.
				const r = clamp(page.lens.metre(at.far) * 0.43, 16, 32)
				for (const side of [-1, 1]) {
					page.strokes.add({
						alpha: 1,
						by: {x: at.x + side * r * 1.45, y: at.y},
						end: 1,
						from: {x: at.x + side * r * 0.39, y: at.y - side * r * 0.88},
						half: 3.2,
						ink: Ink.Teal,
						rim: 1,
						seed: side + 3,
						start: 0,
						tear: 0.8,
						to: {x: at.x + side * r * 0.48, y: at.y + side * r * 0.83}
					})
				}
			}
			this.turn(mark, page.lens.project(me.rig.chest.at, {absolute: true}), at)
			const way = {x: Math.cos(this.bearing), y: Math.sin(this.bearing)}
			const mid = this.beside(mark, way, me, page.lens)
			const to = mark.comes ? {x: -way.x, y: -way.y} : way
			page.strokes.add({
				alpha: mark.near ? 1 : 0.38,
				by: {x: mid.x - to.y * 12, y: mid.y + to.x * 12},
				from: {x: mid.x - (to.x * LONG) / 2, y: mid.y - (to.y * LONG) / 2},
				half: mark.near && mark.lifts ? 5.5 : 3.2,
				ink: mark.comes || mark.eye ? Ink.Teal : Ink.Red,
				rim: 1,
				seed: 0,
				tear: -1,
				to: {x: mid.x + (to.x * LONG) / 2, y: mid.y + (to.y * LONG) / 2}
			})
			// Its key stands beside it, and below it at the right edge.
			const turn = clamp((mid.x + 70 + page.lens.right - page.lens.wide) / 42, 0, 1) * (Math.PI / 2)
			return {x: mid.x + 46 * Math.cos(turn), y: mid.y + 46 * Math.sin(turn)} satisfies Dot
		})
	}

	// A lock crossing the centre keeps its flank. At coincident projections there is
	// no meaningful bearing: keep the last one and limit the turn on departure.
	private turn(mark: Aimed, own: Dot, at: Dot) {
		const span = distance(own, at)
		const angle = Math.atan2(at.y - own.y, at.x - own.x)
		if (this.signed !== mark.who) {
			this.signed = mark.who
			this.flank = at.x - own.x < -24 ? -1 : 1
			this.bearing = span < 8 ? -Math.PI / 2 : angle
		} else if (span >= 8) {
			this.bearing += clamp(wrap(angle - this.bearing), -0.22, 0.22)
		}
	}

	// On a hold the seal touches the stone he would grip. Before somebody it stays clear of the body, and both pass above the
	// actual hood, including in the close camera.
	private beside(mark: Aimed, way: Dot, me: Fighter, lens: Lens) {
		const at = lens.project(mark.at)
		const head = lens.project(me.rig.head.at, {absolute: true})
		const scale = lens.metre(head.far)
		const clearance = smaller(134, scale * 0.42 + 36)
		const top = head.y - scale * 0.31 - 32
		const spot = {x: 0, y: at.y}
		if (mark.who === LAND || mark.eye) {
			const offset = LONG / 2 + 3
			const dx = at.x - lens.project(me.rig.chest.at, {absolute: true}).x
			const beside =
				clamp((clearance + offset - Math.abs(dx)) / offset, 0, 1) * clamp((at.y - top + offset) / offset, 0, 1)
			spot.x = at.x + (clamp(dx / 72, -1, 1) * beside - way.x * (1 - beside)) * offset
			spot.y = at.y - way.y * offset
		} else {
			spot.x = at.x + this.flank * clamp(lens.metre(at.far) * 0.7, 44, 80)
		}
		const x = clamp(spot.x, lens.left + 28, lens.wide - lens.right - 28)
		const above = clamp((clearance + 30 - Math.abs(x - head.x)) / 30, 0, 1)
		return {x, y: larger(lens.top + 28, spot.y - above * larger(0, spot.y - top))} satisfies Dot
	}
}
