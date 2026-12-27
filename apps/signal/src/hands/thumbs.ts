// Fingers and time in, gestures out: pure, so it runs without a page.
// Left: the stick, wherever it lands. On the mark: tap, hold, flick. Everywhere else on the right: the view.
import {Array, MutableHashMap, Number, Option, Schema, Tuple, pipe} from 'effect'

import {Finger} from './finger.ts'
import type {Heard} from './finger.ts'

import {clamp, wrap} from '#rules/math.ts'

// A thumb that rests this long is a hold, in ms.
const HOLD = 260
// Points. A quick thumb is believed after NEAR points, one that creeps only after FAR.
const NEAR = 7.5
const FAR = 28
// Half of what counts as up, in radians.
const UP = 0.9
// Radians the view turns a point: to the side, and up or down.
const TURN = 0.0072

export type Way = typeof Way.Type
// Clockwise from up.
export const Way = Schema.Literals(['up', 'upright', 'right', 'downright', 'down', 'downleft', 'left', 'upleft'])

export type Word = typeof Word.Type
const Word = Schema.Literals(['charge', 'dodge', 'heavy', 'jump', 'release', 'strike'])

export type Gesture = {
	readonly finger: Finger
	// Right and back on the screen.
	readonly toward: Option.Option<readonly [number, number]>
	readonly way: Option.Option<Way>
	readonly what: Heard
	readonly word: Word
}

export type ThumbsHost = {
	readonly isFighting: () => boolean
	readonly look: (dx: number, dy: number) => void
	readonly say: (gesture: Gesture) => void
}

// How much of its edges the phone keeps for itself.
export type Insets = {readonly left: number; readonly low: number; readonly right: number}

// Lost for a blink, or taken by the system, a thumb goes on from where it was. Nearer to where the last one began, it is a new one.
function isSameThumb(old: Finger, finger: Finger) {
	const far = Math.hypot(old.x - finger.x, old.y - finger.y)
	return (
		finger.t - old.gone < (old.isLost ? 450 : 120) &&
		far < (old.isLost ? 90 : 40) &&
		far <= Math.hypot(old.fromX - finger.x, old.fromY - finger.y)
	)
}

// Which way it goes, in radians to the right of up: the line so far, corrected by where it is heading now.
function wayOf(finger: Finger) {
	const line = Math.atan2(finger.x - finger.fromX, finger.fromY - finger.y)
	const share = finger.far < 16 ? 0.5 : 0.25
	return finger.speed > 0.12 ? line + wrap(finger.heading - line) * share : line
}

// It turned well away from its last flick, or stopped: the next begins there.
function renew(finger: Finger) {
	const isTurned = finger.speed > 0.2 && Math.abs(wrap(finger.heading - finger.angle)) > 1.15
	if (isTurned || (finger.speed < 0.06 && finger.told > 24)) finger.again(isTurned ? 20 : 12, {isAtTurn: isTurned})
}

export class Thumbs {
	readonly fingers = MutableHashMap.empty<number, Finger>()
	mark = {r: 62, x: 0, y: 0}
	// Where the stick waits for a thumb.
	rest = {x: 0, y: 0}
	// Right and up, up to 1.
	stick = {x: 0, y: 0}

	private aim = {x: 0, y: 0}
	private ghost = 0
	// Which way this thumb's up leans. It learns.
	private habit = -0.1
	private height = 678
	private readonly host: ThumbsHost
	private left = Option.none<Finger>()
	private now = 0
	private slide = {x: 0, y: 0}
	private strokes = 0
	private width = 382

	constructor(host: ThumbsHost) {
		this.host = host
	}

	// A finger that is down while the phone folds keeps what it was doing.
	size(width: number, height: number, insets: Insets) {
		const by = width > 520 ? 1.2 : 1
		if (width !== this.width || height !== this.height) {
			MutableHashMap.forEach(this.fingers, finger => {
				finger.noteMoved()
			})
		}
		this.width = width
		this.height = height
		this.mark = {r: 62 * by, x: width - insets.right - 86 * by, y: height - insets.low - 112 * by}
		this.rest = {x: insets.left + 78 * by, y: height - insets.low - 116 * by}
	}

	// Generous towards the corner under it, and in a fight all around.
	private isOnMark(x: number, y: number) {
		const across = this.mark.x - x
		const over = this.mark.y - y
		return (
			Math.hypot(across > 0 ? across : across * 0.4, over > 0 ? over : over * 0.4) <
			this.mark.r * (this.host.isFighting() ? 2.05 : 1.28)
		)
	}

	down(id: number, at: {readonly isTouch: boolean; readonly t: number; readonly x: number; readonly y: number}) {
		const hasStick = this.fingers.pipe(
			MutableHashMap.values,
			Array.fromIterable,
			Array.some(finger => finger.kind === 'stick')
		)
		const isStick = at.x < this.width * 0.44 && !hasStick
		const isOnMark = !isStick && this.isOnMark(at.x, at.y)
		const aside = isOnMark ? 'ask' : 'eye'
		const finger = new Finger(id, {...at, isOnMark, kind: isStick ? 'stick' : aside})
		MutableHashMap.set(this.fingers, id, finger)
		if (!isStick) return
		pipe(
			this.left,
			Option.filter(old => isSameThumb(old, finger)),
			Option.match({
				onNone: () => {
					this.stick = {x: 0, y: 0}
				},
				onSome: old => {
					finger.goOnFrom(old)
				}
			})
		)
		this.ghost = 0
		this.steer(finger, 0, 0)
	}

	private steer(finger: Finger, dx: number, dy: number) {
		const [x, y] = finger.steer(dx, dy)
		this.aim = {x, y}
	}

	move(id: number, x: number, y: number, t: number) {
		pipe(
			this.fingers,
			MutableHashMap.get(id),
			Option.map(finger => {
				if (t < finger.t) return
				if (finger.isMoved) {
					finger.jumpTo(x, y, t)
					return
				}
				const dx = x - finger.x
				const dy = y - finger.y
				const ms = Number.max(1, t - finger.t)
				finger.moveTo(x, y, t)
				if (finger.kind === 'stick') {
					this.steer(finger, dx, dy)
				} else if (finger.kind === 'eye') {
					this.beginLook(finger)
				} else if (finger.kind === 'look') {
					// A fast slide turns further.
					const more = 1 + 0.7 * clamp((Math.hypot(dx, dy) / Number.max(4, ms) - 0.5) / 1.5)
					this.host.look(dx * TURN * more, dy * TURN * 0.8 * more)
				} else {
					this.stroke(finger)
				}
			})
		)
	}

	private beginLook(finger: Finger) {
		if (finger.far < 7) return
		finger.become('look')
		this.slide = {
			x: this.slide.x + (finger.x - finger.fromX) * TURN,
			y: this.slide.y + (finger.y - finger.fromY) * TURN * 0.8
		}
	}

	private stroke(finger: Finger) {
		if (finger.kind === 'spent') renew(finger)
		if (finger.kind === 'spent') return
		const far: number = finger.far
		if (far < NEAR) return
		const along = finger.along()
		const angle = wayOf(finger)
		// Between up and the sides it waits for a longer look.
		const edge = Math.abs(Math.abs(wrap(angle - this.habit)) - UP)
		const doubt = 12 * clamp(1 - edge / 0.3)
		if (
			far < (finger.strict > 0 ? finger.strict : clamp(FAR - ((FAR - NEAR) * along) / 0.5, NEAR, FAR)) + doubt ||
			(finger.strict > 0 && along < 0.3)
		) {
			return
		}
		// Still the same flick, told in few points.
		if (
			finger.strict > 0 &&
			Option.contains(finger.said, 'flick') &&
			finger.t - finger.saidAt < 140 &&
			Math.abs(wrap(angle - finger.angle)) < 1
		) {
			finger.become('spent')
		} else {
			this.flick(finger, angle)
		}
	}

	// The eight ways pull; up and its two neighbours are a jump, the other five a dodge.
	private flick(finger: Finger, angle: number) {
		const off = wrap(angle - this.habit)
		const isUp = Math.abs(off) < UP
		const nearest = Number.round(off / (Math.PI / 4), 0)
		const beside = off < 0 ? -2 : 2
		const side = Math.abs(nearest) < 2 ? beside : nearest
		const turn = isUp ? clamp(nearest, -1, 1) : side
		const to = (turn * Math.PI) / 4 + wrap(off - (turn * Math.PI) / 4) * 0.35
		finger.flickTo(angle)
		this.say(finger, 'flick', {
			toward: Option.some(Tuple.make(Number.round(Math.sin(to), 3), -Number.round(Math.cos(to), 3))),
			way: Array.get(Way.literals, (turn + 8) % 8),
			word: isUp ? 'jump' : 'dodge'
		})
	}

	private say(finger: Finger, what: Heard, how: Partial<Gesture> & {readonly word: Word}) {
		finger.say(what)
		this.host.say({finger, toward: Option.none(), way: Option.none(), what, ...how})
	}

	// Once a picture.
	tick(t: number) {
		const dt = clamp(t - this.now, 0, 50)
		this.now = t
		MutableHashMap.forEach(this.fingers, finger => {
			if (dt > 3) finger.countPicture()
			if (finger.isOnMark) this.rests(finger, t)
		})
		// The first points of a slide are caught up softly.
		if (Math.abs(this.slide.x) + Math.abs(this.slide.y) > 1e-5) {
			const share = 1 - Math.exp(-dt / 22)
			const slide = this.slide
			this.host.look(slide.x * share, slide.y * share)
			this.slide = {x: slide.x * (1 - share), y: slide.y * (1 - share)}
		}
		if (this.ghost > 0 && t > this.ghost) this.letGo()
		// A trembling thumb is steadied, a decided one is followed at once.
		const x = this.aim.x - this.stick.x
		const y = this.aim.y - this.stick.y
		const share = 1 - Math.exp(-dt / (4 + 18 * Math.exp(-Math.hypot(x, y) * 14)))
		this.stick = {x: this.stick.x + x * share, y: this.stick.y + y * share}
	}

	private letGo() {
		this.ghost = 0
		this.aim = {x: 0, y: 0}
		this.stick = {x: 0, y: 0}
	}

	private rests(finger: Finger, t: number) {
		if (t - finger.t <= 40 && finger.speed >= 0.1) return
		if (finger.kind === 'ask' && finger.strict === 0) {
			// A page that was stuck sees time pass before it sees the thumb leave: three pictures must agree.
			if (t - finger.since < HOLD || finger.ticks <= 2 || finger.far >= 14) return
			finger.waitUntil(t)
			this.say(finger, 'hold', {word: 'charge'})
			finger.again(12, {isAtTurn: false})
		} else if (finger.kind === 'spent' && t - finger.saidAt > 40 && (finger.speed < 0.1 || t - finger.t > 90)) {
			finger.again(12, {isAtTurn: false})
		} else if (finger.strict > 0 && finger.kind === 'ask') {
			finger.settle()
		}
	}

	// When the system took it, nothing half done is said.
	up(id: number, t: number, how: {readonly isLost: boolean}) {
		pipe(
			this.fingers,
			MutableHashMap.get(id),
			Option.map(finger => {
				MutableHashMap.remove(this.fingers, id)
				const isAtEdge = finger.x < 9 || finger.y > this.height - 9
				finger.leave(t, {isLost: how.isLost || (finger.kind === 'stick' && isAtEdge)})
				if (finger.kind === 'stick') {
					this.left = Option.some(finger)
					if (finger.isLost) {
						this.ghost = t + 90
					} else {
						this.aim = {x: 0, y: 0}
						this.stick = {x: 0, y: 0}
					}
					return
				}
				this.conclude(finger, t)
				if (Option.contains(finger.said, 'flick')) this.learn(finger)
				// Letting go of a charge is the heavy blow. A flick out of it, or a thumb the system took, is not.
				if (Option.contains(finger.said, 'hold') && !finger.isLost) this.say(finger, 'hold', {word: 'heavy'})
				if (finger.isOnMark) {
					this.host.say({finger, toward: Option.none(), way: Option.none(), what: 'release', word: 'release'})
				}
			})
		)
	}

	private conclude(finger: Finger, t: number) {
		if (finger.kind !== 'ask' || finger.strict > 0 || Option.isSome(finger.said) || finger.isLost) return
		if (finger.far >= 9 && finger.peak > 0.36) {
			this.flick(finger, wayOf(finger))
			return
		}
		// Held long enough, though no picture was drawn in time to see it.
		finger.waitUntil(t)
		const isHeld = t - finger.since >= HOLD
		this.say(finger, isHeld ? 'hold' : 'tap', {word: isHeld ? 'charge' : 'strike'})
	}

	// Quick to learn at first, steady after a dozen strokes.
	private learn(finger: Finger) {
		const off = wrap(finger.angle - this.habit)
		const lean = off - (Number.round(off / (Math.PI / 2), 0) * Math.PI) / 2
		if (Math.abs(lean) >= 0.55) return
		this.habit = clamp(this.habit + lean * Number.max(0.06, 0.3 / (1 + this.strokes * 0.4)), -0.55, 0.4)
		this.strokes = Number.increment(this.strokes)
	}

	clear() {
		for (const id of Array.fromIterable(MutableHashMap.keys(this.fingers))) {
			this.up(id, this.now, {isLost: true})
		}
		this.left = Option.none()
		this.slide = {x: 0, y: 0}
		this.letGo()
	}
}
