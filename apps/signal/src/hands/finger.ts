// One thumb from landing to lifting: where it is, where it set out from, and how fast it goes. By itself it means nothing:
// the palm behind the walking thumb, or the system's own swipe along the bottom.
import {Array, Function, Option, pipe} from 'effect'

import type {Glass} from './glass.ts'
import type {Ending} from './presses.ts'

import {larger, smaller} from '#rules/math.ts'

// What the mark above a thumb tells of it.
export const Phase = {Ask: 2, Charge: 5, Ignored: 6, Look: 3, Spent: 4, Stick: 1} as const

export type Point = {readonly at: number; readonly x: number; readonly y: number}

export type Landing = Point & {readonly id: number; readonly still: boolean}

export class Finger {
	at: number
	born: number
	readonly id: number
	phase: number = Phase.Ignored
	// A button or a key: it has no place and can only be pressed, held and let go.
	readonly still: boolean
	x: number
	y: number

	protected fromX: number
	protected fromY: number
	protected readonly glass: Glass
	// When it last set out.
	protected set: number
	protected speed = 0
	protected vx = 0
	protected vy = 0

	// What it does with a point before that is where it is: true if there is nothing more to it.
	protected takes: (point: Point, how: {readonly goesOn: boolean}) => boolean = Function.constFalse
	// After every point, by how much, and when the one before was.
	protected goes: (dx: number, dy: number, before: number) => void = Function.constVoid
	protected left: (at: number, ending: typeof Ending.Type) => void = Function.constVoid
	// Once a picture.
	tick: (at: number) => void = Function.constVoid

	// The newest first.
	private points: readonly Point[]
	private first = Infinity
	private raw: number
	// The page changed under it, not the thumb.
	private shifted = false

	constructor(glass: Glass, landing: Landing) {
		this.glass = glass
		this.id = landing.id
		this.still = landing.still
		this.at = landing.at
		this.born = landing.at
		this.raw = landing.at
		this.set = landing.at
		this.x = landing.x
		this.y = landing.y
		this.fromX = landing.x
		this.fromY = landing.y
		this.points = [landing]
	}

	slip() {
		this.shifted = true
	}

	// Safari's clock stumbles after a hold-up: points of one bundle share a time, an end may carry the time of an older one.
	private clock(at: number) {
		const time = at <= this.raw ? this.at + 8 : larger(at, this.at + 0.5)
		this.raw = larger(at, this.raw)
		return time
	}

	private note(at: number, x: number, y: number) {
		this.points = pipe(this.points, Array.prepend({at, x, y}), Array.take(8))
	}

	protected anchor() {
		this.set = this.at
		this.fromX = this.x
		this.fromY = this.y
	}

	protected get far() {
		return Math.hypot(this.x - this.fromX, this.y - this.fromY)
	}

	// Where it was before its last 12 ms: a thumb rolls as it lifts, and they say nothing.
	protected get unrolled() {
		return Array.findFirst(this.points, point => point.at <= this.at - 12)
	}

	// How far it was, now or then.
	protected get reached() {
		return Option.match(this.unrolled, {
			onNone: () => this.far,
			onSome: point => larger(this.far, Math.hypot(point.x - this.fromX, point.y - this.fromY))
		})
	}

	move(x: number, y: number, at: number) {
		if (this.still) return
		const time = this.clock(at)
		if (this.shifted) {
			this.shifted = false
			this.carry(x, y)
			this.x = x
			this.y = y
			this.at = time
			this.points = [{at: time, x, y}]
			return
		}
		const dx = x - this.x
		const dy = y - this.y
		// It did not rest, the page did, when what comes next goes on the same way.
		const goesOn = this.speed > 0.3 && (dx * this.vx + dy * this.vy) / this.speed > larger(5, Math.hypot(dx, dy) * 0.7)
		this.patch(time, {goesOn})
		if (this.takes({at: time, x, y}, {goesOn})) {
			this.at = time
			return
		}
		const before = this.at
		this.x = x
		this.y = y
		this.at = time
		this.note(time, x, y)
		this.measure()
		if (this.far < 3) this.set = time
		this.goes(dx, dy, before)
	}

	// A resting thumb sends nothing: its stroke begins now, not when it was last heard. And the glass tells a landed thumb's
	// first move late and all at once.
	private patch(at: number, how: {readonly goesOn: boolean}) {
		const gap = at - this.at
		if (gap > 2) {
			this.glass.beat = gap < this.glass.beat ? larger(8, gap) : smaller(17, this.glass.beat + 0.05)
		}
		if (this.points.length === 1) {
			this.first = at
			if (gap > 38) this.note(at - 30, this.x, this.y)
		} else if (!how.goesOn && gap > this.glass.beat * 1.6 && (this.speed < 0.12 || gap > 60)) {
			this.note(at - this.glass.beat, this.x, this.y)
		}
	}

	// Its speed over the last 14 ms: two points at 120 a second, one at 60.
	private measure() {
		pipe(
			this.points,
			Array.drop(1),
			Array.findFirst(point => point.at <= this.at - 14 && !(point.at >= this.first && point.at < this.first + 6)),
			Option.orElse(() => Array.last(this.points)),
			Option.map(point => {
				const ms = larger(4, this.at - point.at)
				this.vx = (this.x - point.x) / ms
				this.vy = (this.y - point.y) / ms
				this.speed = Math.hypot(this.vx, this.vy)
			})
		)
	}

	protected carry(x: number, y: number) {
		this.fromX = x
		this.fromY = y
	}

	// The end of a press that is only late, as after a hold-up, tells the truth. One with the time it landed at, or of a
	// point it was seen to rest at long after, came just now.
	private isTold(at: number) {
		return at > this.raw || (at === this.raw && at > this.born && this.phase !== Phase.Charge)
	}

	// Taken by the system, it says nothing half done.
	lift(to: Point, ending: typeof Ending.Type) {
		const heard = this.isTold(to.at) ? to.at : this.glass.now
		if (ending === 'released' && !this.still && (to.x !== this.x || to.y !== this.y)) this.move(to.x, to.y, to.at)
		this.left(this.still ? to.at : larger(heard, this.at), ending)
	}
}
