// Fingers and time in, words out: pure, so it runs without a page.
// Where a finger lands says what it is for. Left: the stick, wherever it lands. On the one mark it acts and never turns the view: a tap hits, a stroke up jumps, any other stroke dodges there, held in the air it is the rope. Everywhere else it is the view at any speed, and only a plain tap hits.
import {Array, Function, MutableHashMap, Number, Option, Predicate, Schema, Tuple, pipe} from 'effect'

import {clamp, hyp2, wrap} from '#rules/math.ts'

// Points a finger goes before it means a way.
const FAR = 13
// How far the stick reaches, in points.
const REACH = 40
// Radians the view turns a point.
const TURN = 0.0072
// Milliseconds after which a thumb held in the air is the rope.
const HOLD = 110

export type Stroke = typeof Stroke.Type
const Stroke = Schema.Literals(['up', 'right', 'down', 'left', 'tap'])
export type Word = typeof Word.Type
const Word = Schema.Literals(['dodge', 'hit', 'jump'])
export type FingerKind = typeof FingerKind.Type
const FingerKind = Schema.Literals(['ask', 'eye', 'look', 'read', 'rope', 'stick'])

export type Said = {readonly amend: boolean; readonly by: string; readonly what: Stroke; readonly word: Word}

export type TouchHost = {
	readonly free: (by: string) => void
	// The last instant before a blow: a touch acts at once.
	readonly isLast: () => boolean
	readonly rope: (by: string) => void
	readonly say: (said: Said) => void
	// How much this moment calls for a jump, 0 to 1: it is heard a little wider then.
	readonly wantsUp: () => number
}

function wordOf(what: Stroke, where: {readonly isAir: boolean}) {
	if (what === 'up') return 'jump' as const
	return what === 'tap' || (what === 'down' && where.isAir) ? ('hit' as const) : ('dodge' as const)
}

export class Finger {
	readonly by: string
	readonly isOnMark: boolean
	k: FingerKind = 'ask'
	what: Option.Option<Stroke> = Option.none()
	x: number
	y: number
	x0: number
	y0: number
	t: number
	last: number
	gone = 0
	said = 0
	isAgain = false
	private early: Option.Option<readonly [number, number]> = Option.none()

	constructor(id: number, at: {readonly isOnMark: boolean; readonly x: number; readonly y: number}, t: number) {
		this.by = `f${id}`
		this.isOnMark = at.isOnMark
		this.x = at.x
		this.y = at.y
		this.x0 = at.x
		this.y0 = at.y
		this.t = t
		this.last = t
	}

	get far() {
		return hyp2(this.x - this.x0, this.y - this.y0)
	}

	become(k: FingerKind) {
		this.k = k
	}

	from(x: number, y: number) {
		this.x0 = x
		this.y0 = y
	}

	// A finger that stays on the mark may stroke again from where it rests.
	again(x: number, y: number, t: number) {
		this.k = 'ask'
		this.from(x, y)
		this.t = t
		this.isAgain = true
		this.what = Option.none()
		this.early = Option.none()
	}

	say(what: Stroke, t: number) {
		this.k = 'read'
		this.what = Option.some(what)
		this.said = t
	}

	leave(t: number) {
		this.gone = t
	}

	goTo(x: number, y: number, t: number) {
		this.x = x
		this.y = y
		this.last = t
		if (Option.isNone(this.early) && this.far >= 8) this.early = Option.some(Tuple.make(x, y))
	}

	// The end of a leash: what you drag along when the thumb goes further than the stick reaches.
	leash(reach: number) {
		if (this.far <= reach) return
		const k = 1 - reach / this.far
		this.from(this.x0 + (this.x - this.x0) * k, this.y0 + (this.y - this.y0) * k)
	}

	// The thumb turns about its root: the beginning of a stroke is truer than its end.
	get angle() {
		const now = Math.atan2(this.x - this.x0, this.y0 - this.y)
		return Option.match(this.early, {
			onNone: Function.constant(now),
			onSome: at => {
				const first = Math.atan2(at[0] - this.x0, this.y0 - at[1])
				return first + wrap(now - first) * 0.4
			}
		})
	}
}

export class Touch {
	readonly fingers = MutableHashMap.empty<number, Finger>()
	// Where things are: the one mark, the resting stick, and where a slide of the view is shown.
	mark = {hitAt: -9999, r: 62, x: 0, y: 0}
	rest = {x: 0, y: 0}
	home = {x: 0, y: 0}
	air = false
	done: Option.Option<Finger> = Option.none()
	stick = {x: 0, y: 0}

	private readonly host: TouchHost
	// Where your up is; it learns.
	private habit = -0.1
	private lookX = 0
	private lookY = 0
	private softX = 0
	private softY = 0
	private ticked = 0
	private landed = 0
	private wide = 382
	private left: Option.Option<Finger> = Option.none()

	constructor(host: TouchHost) {
		this.host = host
	}

	size(w: number, h: number, low: number) {
		const k = w > 520 ? 1.2 : 1
		this.wide = w
		this.mark = {hitAt: -9999, r: 62 * k, x: w - 86 * k, y: h - low - 112 * k}
		this.rest = {x: 78 * k, y: h - low - 116 * k}
		this.home = {x: w * 0.72, y: Number.max(h * 0.3, h - low - 250 * k - 60)}
	}

	get isBusy() {
		return MutableHashMap.size(this.fingers) > 0
	}

	get list() {
		return Array.fromIterable(MutableHashMap.values(this.fingers))
	}

	isOnMark(x: number, y: number) {
		return hyp2(this.mark.x - x, this.mark.y - y) < this.mark.r * 1.28
	}

	clear() {
		for (const finger of this.list) this.host.free(finger.by)
		MutableHashMap.clear(this.fingers)
		this.stick = {x: 0, y: 0}
		this.lookX = 0
		this.lookY = 0
		this.softX = 0
		this.softY = 0
	}

	tick(t: number) {
		// The first points of a slide are caught up softly.
		const k = 1 - Math.exp(-(t - this.ticked) / 22)
		this.ticked = t
		this.lookX += this.softX * k
		this.lookY += this.softY * k
		this.softX *= 1 - k
		this.softY *= 1 - k
		if (this.air) this.landed = t
		for (const f of this.list) this.rests(f, t)
	}

	// A resting thumb: in the air the rope, on the ground a hit, which held on is the heavy one.
	private rests(f: Finger, t: number) {
		if (this.air && this.holds(f, t)) {
			f.become('rope')
			f.from(f.x, f.y)
			this.host.rope(f.by)
		} else if (f.k === 'rope' && t - this.landed > 250) {
			this.begin(f, f.x, f.y, t)
		} else if (f.k === 'ask' && !f.isAgain && !this.air && t - f.t >= 140 && f.far < 5) {
			this.say(f, 'tap')
		}
	}

	private holds(f: Finger, t: number) {
		if (Array.some(this.list, one => one.k === 'rope')) return false
		if (f.k === 'ask') return !f.isAgain && t - f.t >= HOLD
		return f.k === 'read' && Option.contains(f.what, 'up') && t - f.said >= HOLD + 60
	}

	private begin(f: Finger, x: number, y: number, t: number) {
		this.host.free(f.by)
		f.again(x, y, t)
	}

	takeLook() {
		const look = {x: this.lookX, y: this.lookY}
		this.lookX = 0
		this.lookY = 0
		return look
	}

	// Near straight up is a jump, far from it down, between them the side.
	private way(f: Finger) {
		const off = wrap(f.angle - this.habit)
		if (Math.abs(off) < 0.9 + 0.2 * clamp(this.host.wantsUp())) return 'up' as const
		if (Math.abs(off) > 2.4) return 'down' as const
		return off > 0 ? ('right' as const) : ('left' as const)
	}

	private say(f: Finger, what: Stroke, options: {readonly amend?: boolean} = {}) {
		f.say(what, Number.max(f.last, this.ticked))
		this.host.say({amend: options.amend === true, by: f.by, what, word: wordOf(what, {isAir: this.air})})
	}

	down(id: number, x: number, y: number, t: number) {
		const f = new Finger(id, {isOnMark: this.isOnMark(x, y), x, y}, t)
		MutableHashMap.set(this.fingers, id, f)
		if (f.isOnMark) {
			this.mark = {...this.mark, hitAt: t}
			if (this.host.isLast()) this.say(f, 'tap')
			return
		}
		if (x >= this.wide * 0.44 || Array.some(this.list, one => one.k === 'stick')) {
			f.become('eye')
			return
		}
		f.become('stick')
		// Lifted for a blink: the stick is still where it was.
		pipe(
			this.left,
			Option.filter(old => t - old.gone < 450 && hyp2(old.x - x, old.y - y) < 70),
			Option.map(old => {
				f.from(old.x0, old.y0)
			})
		)
		this.steer(f)
	}

	private steer(f: Finger) {
		f.leash(REACH)
		const k = f.far > 0 ? clamp((f.far - 4) / (REACH * 0.55)) / f.far : 0
		this.stick = {x: (f.x - f.x0) * k, y: (f.y0 - f.y) * k}
	}

	move(id: number, x: number, y: number, t: number) {
		const f = this.finger(id)
		if (Predicate.isUndefined(f)) return
		const before = {t: f.last, x: f.x, y: f.y} as const
		// It rested since its stroke: the next one begins where it rests.
		if (f.k === 'read' && t - f.last > 90) this.begin(f, before.x, before.y, before.t)
		f.goTo(x, y, t)
		if (f.k === 'stick') this.steer(f)
		else if (f.k === 'eye') this.open(f)
		else if (f.k === 'look') this.turn(x - before.x, y - before.y, t - before.t)
		else if (f.k !== 'rope') this.strokes(f, t)
	}

	private finger(id: number) {
		return Option.getOrUndefined(MutableHashMap.get(this.fingers, id))
	}

	private open(f: Finger) {
		if (f.far < 7) return
		f.become('look')
		this.softX += (f.x - f.x0) * TURN
		this.softY += (f.y - f.y0) * TURN * 0.8
	}

	// A fast slide turns further.
	private turn(dx: number, dy: number, ms: number) {
		const more = Number.increment(0.7 * clamp((hyp2(dx, dy) / Number.max(4, ms) - 0.5) / 1.5))
		this.lookX += dx * TURN * more
		this.lookY += dy * TURN * 0.8 * more
	}

	private strokes(f: Finger, t: number) {
		if (f.k === 'ask' && f.far >= FAR) {
			this.say(f, this.way(f))
		} else if (Option.contains(f.what, 'tap') && f.far >= 16) {
			// It began as a hit and is a stroke after all: put right while nothing was touched yet, else a press of its own.
			const amend = t - f.t < 190
			if (!amend) this.host.free(f.by)
			this.say(f, this.way(f), {amend})
		}
	}

	up(id: number, t: number) {
		const f = this.finger(id)
		if (Predicate.isUndefined(f)) return
		if ((f.k === 'ask' || f.k === 'eye') && !f.isAgain && t - f.t < 450) this.say(f, 'tap')
		MutableHashMap.remove(this.fingers, id)
		f.leave(t)
		if (f.k === 'stick') {
			this.stick = {x: 0, y: 0}
			this.left = Option.some(f)
			return
		}
		this.host.free(f.by)
		this.done = Option.some(f)
		if (Option.contains(f.what, 'up') && f.far > 24 && Math.abs(f.angle) < 0.9) {
			this.habit = clamp(this.habit + wrap(f.angle - this.habit) * 0.12, -0.4, 0.3)
		}
	}
}
