// One finger on the glass, from where it landed to where it is now. Points and milliseconds.
import {Array, Number, Option, Schema, Tuple, pipe} from 'effect'

import {clamp, soft} from '#rules/math.ts'

// The stick: nothing below DEAD, all of it 23 further on, and past REACH it drags its base along.
const DEAD = 3
const REACH = 36

export type FingerKind = typeof FingerKind.Type
const FingerKind = Schema.Literals(['ask', 'eye', 'look', 'spent', 'stick'])

export type Heard = typeof Heard.Type
const Heard = Schema.Literals(['flick', 'hold', 'release', 'tap'])

export type Past = {readonly t: number; readonly x: number; readonly y: number}

export class Finger {
	// Which way its last flick went, in radians to the right of up.
	angle = 0
	readonly born: number
	readonly id: number
	// The page changed under it, so its next jump is the page's.
	isMoved = false
	readonly isOnMark: boolean
	readonly isTouch: boolean
	kind: FingerKind
	// Taken by the system, or gone over an edge of the glass.
	isLost = false
	gone = 0
	// How fast it went the way of its stroke, at most.
	peak = 0
	// Counts its strokes; a new one starts where it rested or turned.
	round = 0
	said = Option.none<Heard>()
	// Never, until it says something.
	saidAt = Infinity
	speed = 0
	// Points a further stroke of the same finger needs before it counts; 0 for its first.
	strict = 0
	// Pictures drawn since it landed.
	ticks = 0
	t: number
	vx = 0
	vy = 0
	x: number
	y: number
	// Where its stroke began, and when it landed.
	fromX: number
	fromY: number
	since: number

	private past: Array.NonEmptyReadonlyArray<Past>
	// Where it was a moment ago.
	private trail: Past

	constructor(
		id: number,
		at: {readonly isOnMark: boolean; readonly isTouch: boolean; readonly kind: FingerKind; readonly t: number} & Past
	) {
		this.id = id
		this.isOnMark = at.isOnMark
		this.isTouch = at.isTouch
		this.kind = at.kind
		this.born = at.t
		this.since = at.t
		this.t = at.t
		this.x = at.x
		this.y = at.y
		this.fromX = at.x
		this.fromY = at.y
		this.trail = {t: at.t, x: at.x, y: at.y}
		this.past = [this.trail]
	}

	get far() {
		return Math.hypot(this.x - this.fromX, this.y - this.fromY)
	}

	// Milliseconds its last points cover.
	get told() {
		return this.t - Array.headNonEmpty(this.past).t
	}

	get heading() {
		return Math.atan2(this.vx, -this.vy)
	}

	become(kind: FingerKind) {
		this.kind = kind
	}

	noteMoved() {
		this.isMoved = true
	}

	flickTo(angle: number) {
		this.angle = angle
	}

	// The page moved, not the finger.
	jumpTo(x: number, y: number, t: number) {
		this.isMoved = false
		if (this.kind === 'stick') {
			this.fromX += x - this.x
			this.fromY += y - this.y
		} else if (this.kind !== 'look' && this.kind !== 'eye') {
			this.kind = 'spent'
			this.fromX = x
			this.fromY = y
		}
		this.x = x
		this.y = y
		this.t = t
		this.past = [{t, x, y}]
	}

	// Its speed is that of the last 14 ms or so: two points at 120 a second, one at 60.
	moveTo(x: number, y: number, t: number) {
		this.x = x
		this.y = y
		this.t = t
		this.past = pipe(this.past, Array.takeRight(7), Array.append({t, x, y}))
		this.trail = pipe(
			this.past,
			Array.findLast(point => point.t <= t - 14),
			Option.getOrElse(() => Array.headNonEmpty(this.past))
		)
		const ms = Number.max(4, t - this.trail.t)
		this.vx = (x - this.trail.x) / ms
		this.vy = (y - this.trail.y) / ms
		this.speed = Math.hypot(this.vx, this.vy)
	}

	// Goes on as the stick another finger was a blink ago.
	goOnFrom(old: Finger) {
		this.fromX = old.fromX + this.x - old.x
		this.fromY = old.fromY + this.y - old.y
		this.since = this.t - 99
	}

	// How far the stick is pushed, right and up, after this finger moved so much.
	steer(dx: number, dy: number) {
		// The pad of a landing thumb flattens and slides a little: that is not a wish to walk.
		if (this.t - this.since < 34 && this.far < 5 && this.speed < 0.3) {
			this.fromX = this.x
			this.fromY = this.y
		}
		const long: number = this.far
		if (long <= 0) return Tuple.make(0, 0)
		// Turning back is meant at once: the base comes to meet the thumb.
		const back = -(dx * (this.x - this.fromX) + dy * (this.y - this.fromY)) / long
		if (back > 0 && this.speed > 0.22) this.drag(Number.min(back * 0.75, long) / long)
		if (this.far > REACH) this.drag(1 - REACH / this.far)
		const out: number = this.far
		const share = clamp((out - DEAD) / 23)
		const by = out > 0 ? (share * 0.5 + soft(share) * 0.5) / out : 0
		return Tuple.make((this.x - this.fromX) * by, -(this.y - this.fromY) * by)
	}

	private drag(share: number) {
		this.fromX += (this.x - this.fromX) * share
		this.fromY += (this.y - this.fromY) * share
	}

	// A trembling finger that rests takes its base along.
	settle() {
		this.drag(0.2)
	}

	say(what: Heard) {
		this.kind = 'spent'
		this.said = Option.some(what)
		this.saidAt = this.t
	}

	// Its next stroke begins at the turn it just made, or right here.
	again(strict: number, where: {readonly isAtTurn: boolean}) {
		this.fromX = where.isAtTurn ? this.trail.x : this.x
		this.fromY = where.isAtTurn ? this.trail.y : this.y
		this.kind = 'ask'
		this.peak = 0
		this.round = Number.increment(this.round)
		this.strict = strict
	}

	waitUntil(t: number) {
		this.t = Number.max(this.t, t)
	}

	// Speed along the stroke so far.
	along() {
		const speed = (this.vx * (this.x - this.fromX) + this.vy * (this.y - this.fromY)) / this.far
		this.peak = Number.max(this.peak, speed)
		return speed
	}

	leave(t: number, how: {readonly isLost: boolean}) {
		this.gone = t
		this.isLost = how.isLost
	}

	countPicture() {
		this.ticks = Number.increment(this.ticks)
	}
}
