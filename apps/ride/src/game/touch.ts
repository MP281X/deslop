// Fingers and time in, words out: pure, so it runs without a page.
// The left part is the stick, wherever the thumb lands. On the right, anywhere: a tap, a stroke up or down acts; sideways is always the view, and only a short flick is a cut across. One mark: dodge.
import {Array, Function, MutableHashMap, Number, Option, Predicate, Record, Schema, Tuple, pipe} from 'effect'

import {clamp, hyp2, wrap} from '#rules/math.ts'

// Points a finger goes before it means a way.
const FAR = 13
// Milliseconds in which a flick across must be gone.
const SHORT = 170
// How far the stick reaches, in points.
const REACH = 40
// Radians the view turns a point.
const TURN = 0.0072
// Where a right thumb's stroke really points; it learns yours.
const WAYS: Likely = {down: 3, left: -1.55, right: 1.45, up: -0.12}
const EVEN: Likely = {down: 0, left: 0, right: 0, up: 0}

export type Way = typeof Way.Type
const Way = Schema.Literals(['up', 'right', 'down', 'left'])
export type Stroke = typeof Stroke.Type
const Stroke = Schema.Literals([...Way.literals, 'tap', 'dodge'])
export type Word = typeof Word.Type
const Word = Schema.Literals(['dodge', 'hit', 'jump'])
export type FingerKind = typeof FingerKind.Type
const FingerKind = Schema.Literals(['ask', 'look', 'mark', 'read', 'rope', 'stick'])

export type Said = {readonly amend: boolean; readonly by: string; readonly what: Stroke; readonly word: Word}
export type Likely = Readonly<Record<Way, number>>
export type Sample = {
	readonly dx: number
	readonly dy: number
	readonly t: number
	readonly x: number
	readonly y: number
}

export type TouchHost = {
	readonly free: (by: string) => void
	// The last instant before a blow: a touch acts at once.
	readonly isLast: () => boolean
	readonly likely: () => Likely
	readonly rope: (by: string) => void
	readonly say: (said: Said) => void
}

function wordOf(what: Stroke) {
	if (what === 'up') return 'jump' as const
	return what === 'dodge' ? ('dodge' as const) : ('hit' as const)
}

function gone(f: Finger, t: number) {
	if (t - f.last >= 60 || f.far < FAR + 6) return false
	return t - f.t < SHORT || (t - f.t < 230 && Option.exists(f.flick, one => one.speed > 0.55))
}

// Sideways, slowly or after a rest a finger only looks.
function looks(f: Finger, way: Way, t: number) {
	return way === 'left' || way === 'right' || f.far / Number.max(8, t - f.start) < 0.3 || f.start - f.t > 260
}

// In the air a thumb that rests is the rope.
function holds(f: Finger, t: number) {
	if (f.k === 'ask') return !f.isAgain && t - f.t >= 150 && f.far < FAR
	return f.k === 'read' && Option.contains(f.what, 'up') && t - f.t >= 280
}

export class Finger {
	readonly by: string
	k: FingerKind = 'ask'
	what: Option.Option<Stroke> = Option.none()
	x: number
	y: number
	x0: number
	y0: number
	t: number
	last: number
	gone = 0
	// The view this finger has turned so far, given back if it was a stroke after all.
	turnedX = 0
	turnedY = 0
	samples: readonly Sample[] = []
	isAgain = false
	isFixed = false
	private began: Option.Option<number> = Option.none()
	private early: Option.Option<readonly [number, number]> = Option.none()

	constructor(id: number, x: number, y: number, t: number) {
		this.by = `f${id}`
		this.x = x
		this.y = y
		this.x0 = x
		this.y0 = y
		this.t = t
		this.last = t
	}

	get far() {
		return hyp2(this.x - this.x0, this.y - this.y0)
	}

	become(k: FingerKind) {
		this.k = k
		this.samples = []
	}

	from(x: number, y: number) {
		this.x0 = x
		this.y0 = y
	}

	// A finger that stays on the glass may begin again from where it rests.
	again(x: number, y: number, t: number) {
		this.become('ask')
		this.from(x, y)
		this.t = t
		this.isAgain = true
		this.isFixed = false
		this.what = Option.none()
		this.began = Option.none()
		this.early = Option.none()
		this.turnedX = 0
		this.turnedY = 0
	}

	say(what: Stroke) {
		this.k = 'read'
		this.what = Option.some(what)
	}

	leave(t: number) {
		this.gone = t
	}

	fix() {
		this.isFixed = true
	}

	goTo(x: number, y: number, t: number) {
		this.x = x
		this.y = y
		this.last = t
	}

	keep(sample: Sample, ms: number) {
		this.samples = Array.filter([...this.samples, sample], one => sample.t - one.t <= ms || one === sample)
	}

	turned(x: number, y: number) {
		this.turnedX += x
		this.turnedY += y
	}

	// The end of a leash: what you drag along when the thumb goes further than the stick reaches.
	leash(reach: number) {
		if (this.far <= reach) return
		const k = 1 - reach / this.far
		this.from(this.x0 + (this.x - this.x0) * k, this.y0 + (this.y - this.y0) * k)
	}

	note(before: number) {
		if (Option.isNone(this.began) && this.far > 2.5) this.began = Option.some(Number.max(this.t, before))
		if (Option.isNone(this.early) && this.far >= 9) this.early = Option.some(Tuple.make(this.x, this.y))
	}

	get start() {
		return Option.getOrElse(this.began, Function.constant(this.t))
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

	// How fast it went in the last instant, in points a millisecond, and which way.
	get flick() {
		return Option.map(Array.head(this.samples), first => ({
			angle: Math.atan2(this.x - first.x, first.y - this.y),
			far: hyp2(this.x - first.x, this.y - first.y),
			first,
			speed: hyp2(this.x - first.x, this.y - first.y) / Number.max(8, this.last - first.t + 8)
		}))
	}
}

export class Touch {
	readonly fingers = MutableHashMap.empty<number, Finger>()
	// Where the marks are: dodge, the resting stick, and where the right thumb is shown its strokes.
	mark = {hitAt: -9999, r: 46, x: 0, y: 0}
	rest = {x: 0, y: 0}
	home = {x: 0, y: 0}
	air = false
	done: Option.Option<Finger> = Option.none()
	stick = {x: 0, y: 0}

	private readonly host: TouchHost
	private habit: Likely = EVEN
	private lookX = 0
	private lookY = 0
	private youngX = 0
	private youngY = 0
	private ticked = 0
	private wide = 382
	private left: Option.Option<Finger> = Option.none()

	constructor(host: TouchHost) {
		this.host = host
	}

	size(w: number, h: number, low: number) {
		const k = w > 520 ? 1.22 : 1
		this.wide = w
		this.mark = {hitAt: -9999, r: 46 * k, x: w - 62 * k, y: h - low - 70 * k}
		this.rest = {x: 78 * k, y: h - low - 116 * k}
		this.home = {x: w - 118 * k, y: h - low - 196 * k}
	}

	get isBusy() {
		return MutableHashMap.size(this.fingers) > 0
	}

	get list() {
		return Array.fromIterable(MutableHashMap.values(this.fingers))
	}

	clear() {
		for (const finger of this.list) this.host.free(finger.by)
		MutableHashMap.clear(this.fingers)
		this.stick = {x: 0, y: 0}
		this.lookX = 0
		this.lookY = 0
		this.youngX = 0
		this.youngY = 0
	}

	// The view waits for the first instant of a look, it may still be a flick; then it catches up softly.
	tick(t: number) {
		const k = 1 - Math.exp(-(t - this.ticked) / 28)
		this.ticked = t
		if (!Array.some(this.list, f => f.k === 'look' && t - f.t < SHORT)) {
			this.lookX += this.youngX * k
			this.lookY += this.youngY * k
			this.youngX *= 1 - k
			this.youngY *= 1 - k
		}
		for (const f of this.list) {
			if (this.air && holds(f, t)) {
				f.become('rope')
				this.host.rope(f.by)
			} else if (!this.air && f.k === 'rope') {
				this.begin(f, f.x, f.y, t)
			}
		}
	}

	private begin(f: Finger, x: number, y: number, t: number) {
		this.host.free(f.by)
		f.again(x, y, t)
	}

	private turn(f: Finger, dx: number, dy: number, t: number) {
		const x = dx * TURN
		const y = dy * TURN * 0.8
		f.turned(x, y)
		if (t - f.t < SHORT || hyp2(this.youngX, this.youngY) > 1e-4) {
			this.youngX += x
			this.youngY += y
			return
		}
		this.lookX += x
		this.lookY += y
	}

	private look(f: Finger, t: number) {
		f.become('look')
		this.turn(f, f.x - f.x0, f.y - f.y0, t)
	}

	takeLook() {
		const look = {x: this.lookX, y: this.lookY}
		this.lookX = 0
		this.lookY = 0
		return look
	}

	// How well each way fits: the angle against your own habit, and what makes sense at this moment.
	private read(angle: number) {
		const likely = this.host.likely()
		return Array.reduce(Way.literals, {best: -1e9, sure: 0, way: Way.make('up')}, (top, way) => {
			const off = wrap(angle - WAYS[way] - this.habit[way]) / 0.52
			const fit = (-off * off) / 2 + likely[way]
			if (fit > top.best) return {best: fit, sure: fit - top.best, way}
			return {...top, sure: Number.min(top.sure, top.best - fit)}
		})
	}

	private say(f: Finger, what: Stroke, options: {readonly amend?: boolean} = {}) {
		f.say(what)
		this.host.say({amend: options.amend === true, by: f.by, what, word: wordOf(what)})
	}

	down(id: number, x: number, y: number, t: number) {
		const f = new Finger(id, x, y, t)
		if (x < this.wide * 0.44) {
			if (Array.some(this.list, one => one.k === 'stick')) return
			f.become('stick')
			// Lifted for a blink: the stick is still where it was.
			pipe(
				this.left,
				Option.filter(old => t - old.gone < 450 && hyp2(old.x - x, old.y - y) < 70),
				Option.map(old => {
					f.from(old.x0, old.y0)
				})
			)
			MutableHashMap.set(this.fingers, id, f)
			this.steer(f)
			return
		}
		MutableHashMap.set(this.fingers, id, f)
		if (hyp2(this.mark.x - x, this.mark.y - y) < this.mark.r * 1.2) {
			this.say(f, 'dodge')
			f.become('mark')
			this.mark = {...this.mark, hitAt: t}
		} else if (this.host.isLast()) {
			this.say(f, 'tap')
		}
	}

	private steer(f: Finger) {
		f.leash(REACH)
		const k = f.far > 0 ? clamp((f.far - 4) / (REACH * 0.55)) / f.far : 0
		this.stick = {x: (f.x - f.x0) * k, y: (f.y0 - f.y) * k}
	}

	move(id: number, x: number, y: number, t: number) {
		const f = this.finger(id)
		if (Predicate.isUndefined(f)) return
		const before = {dx: x - f.x, dy: y - f.y, t: f.last, x: f.x, y: f.y}
		f.goTo(x, y, t)
		if (f.k === 'stick') this.steer(f)
		else if (f.k === 'look') this.moveLook(f, before, t)
		else if (f.k !== 'mark' && f.k !== 'rope') this.moveStroke(f, before, t)
	}

	private finger(id: number) {
		return Option.getOrUndefined(MutableHashMap.get(this.fingers, id))
	}

	// The view follows the finger, until it ends in a flick upwards.
	private moveLook(f: Finger, before: Sample, t: number) {
		this.turn(f, before.dx, before.dy, t)
		f.keep({...before, t}, 55)
		const flick = Option.getOrUndefined(f.flick)
		if (Predicate.isUndefined(flick) || flick.far <= 30 || flick.speed <= 1 || t - f.t <= SHORT) return
		if (this.read(flick.angle).way !== 'up') return
		for (const sample of f.samples) {
			this.lookX -= sample.dx * TURN
			this.lookY -= sample.dy * TURN * 0.8
		}
		this.begin(f, flick.first.x, flick.first.y, flick.first.t)
		this.say(f, 'up')
	}

	private moveStroke(f: Finger, before: Sample, t: number) {
		if (f.k === 'read' && t - before.t > 90) this.begin(f, before.x, before.y, before.t)
		if (Option.contains(f.what, 'tap') && t - f.t > 190 && f.far > FAR) {
			this.host.free(f.by)
			this.look(f, t)
			return
		}
		f.note(before.t)
		if (f.far < FAR) return
		const read = this.read(f.angle)
		if (f.k === 'ask') {
			if (looks(f, read.way, t)) this.look(f, t)
			else if (read.sure > 0.5 || f.far > 22) this.say(f, read.way)
			return
		}
		this.mend(f, read, t)
	}

	// The first centimetre lied, or it began as a tap: the rest of the stroke puts it right, while nothing was touched yet.
	private mend(f: Finger, read: {readonly sure: number; readonly way: Way}, t: number) {
		if (Option.contains(f.what, read.way) || f.isFixed || t - f.t >= 190) return
		if (Option.contains(f.what, 'tap') ? f.far > 16 : f.far > 26 && read.sure > 1.2) {
			f.fix()
			this.say(f, read.way, {amend: true})
		}
	}

	up(id: number, t: number) {
		const f = this.finger(id)
		if (Predicate.isUndefined(f)) return
		if (f.k === 'ask' && f.far >= FAR) {
			this.say(f, this.read(f.angle).way)
		} else if (f.k === 'ask' && !f.isAgain && t - f.t < 450) {
			this.say(f, 'tap')
		} else if (f.k === 'look' && gone(f, t)) {
			// Gone at once: it was a flick, so the view goes back.
			this.lookX -= f.turnedX - this.youngX
			this.lookY -= f.turnedY - this.youngY
			this.youngX = 0
			this.youngY = 0
			this.say(f, this.read(f.angle).way)
		}
		MutableHashMap.remove(this.fingers, id)
		f.leave(t)
		if (f.k === 'stick') {
			this.stick = {x: 0, y: 0}
			this.left = Option.some(f)
			return
		}
		this.host.free(f.by)
		this.done = Option.some(f)
		this.learn(f)
	}

	private learn(f: Finger) {
		pipe(
			f.what,
			Option.filter((what): what is Way => what !== 'tap' && what !== 'dodge'),
			Option.map(way => {
				const off = wrap(f.angle - WAYS[way])
				if (f.far <= 24 || Math.abs(off) >= 0.9) return
				this.habit = Record.map(this.habit, (old, one) =>
					one === way ? clamp(old + (off - old) * 0.15, -0.45, 0.45) : old
				)
			})
		)
	}
}
