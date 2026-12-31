// The fighting thumb: a tap cuts, holding loads, a flick up jumps or parries, a flick to a side dodges.
import {Number, Option, pipe} from 'effect'

import {feel} from './feel.ts'
import {Finger, Phase} from './finger.ts'
import type {Landing, Point} from './finger.ts'
import type {Glass} from './glass.ts'
import type {Ending} from './presses.ts'

import {clamp, wrap} from '#rules/math.ts'
import {Word} from '#rules/wire.ts'

// How a stroke is read after a rest: strictly, until its first point tells that the thumb never rested.
const READING = {First: 2, Free: 0, Strict: 1} as const

export class FightFinger extends Finger {
	override phase: number = Phase.Ask

	private angle = 0
	private calm: number
	private fast = false
	// It holds what a flick up began.
	private holds = false
	private readonly landX: number
	private readonly landY: number
	private peak = 0
	private peakAt = 0
	private peakX = 0
	private peakY = 0
	private reading: number = READING.Free
	private saidAt = -Infinity
	// Where its last flick began.
	private startX = 0
	private startY = 0
	private ticks = 0

	constructor(glass: Glass, landing: Landing) {
		super(glass, landing)
		this.calm = landing.at
		this.landX = landing.x
		this.landY = landing.y
		this.say(Word.Touch, landing.at)
	}

	private say(word: number, at: number, way = 0) {
		this.glass.say({at, born: this.born, finger: this, way, word})
		if (word !== Word.Touch) this.saidAt = at
	}

	private setOut() {
		this.anchor()
		this.peak = 0
	}

	protected override takes = (point: Point, how: {readonly goesOn: boolean}) => {
		if (this.reading === READING.First) {
			this.reading = how.goesOn ? READING.Free : READING.Strict
			if (how.goesOn) {
				this.calm = point.at
				this.set = -Infinity
			}
		}
		// Over the edge of the glass a point is pinned and lies about its way: judge by what came before.
		return (
			this.isOver(point) &&
			Option.exists(this.toFlick(point.at), least => {
				const flicks = this.far >= least.over && this.peak > 0.4
				if (flicks) this.flick(point.at, this.heading)
				return flicks
			})
		)
	}

	private isOver(point: Point) {
		return !(
			Number.between(point.x, {maximum: this.glass.edges.wide - 2, minimum: 2}) &&
			Number.between(point.y, {maximum: this.glass.edges.high - 2, minimum: 2})
		)
	}

	protected override goes = (_dx: number, _dy: number, before: number) => {
		if (this.speed > 0.12) {
			this.calm = this.at
			this.fast = this.speed > 0.25
		}
		const phase = this.phase
		this.rest(phase === Phase.Ask ? this.at : before)
		if (this.phase === phase) this.stroke(this.at)
	}

	override tick = (at: number) => {
		this.ticks = Number.increment(this.ticks)
		this.rest(at)
	}

	// How fast it goes straight away from where it set out, and where it went when that was fastest.
	private along(far: number) {
		if (far < 0.01) return 0
		const speed = (this.vx * (this.x - this.fromX) + this.vy * (this.y - this.fromY)) / far
		if (speed > this.peak && (this.at - this.born > 24 || speed > 0.5)) {
			this.peak = speed
			this.peakX = this.vx / this.speed
			this.peakY = this.vy / this.speed
			this.peakAt = this.at
		}
		return speed
	}

	// Its line so far and where it went when it was fastest: landing and lifting both bend the ends of a line.
	private get heading() {
		return this.headingTo(this, this.peak > 0.1 ? 1.4 : 0)
	}

	private get headingBeforeLifting() {
		const share = this.peak > 0.1 ? 1.4 : 0
		return pipe(
			this.unrolled,
			Option.filter(point => Math.hypot(point.x - this.fromX, point.y - this.fromY) > 5),
			Option.match({
				onNone: () => this.headingTo(this, share),
				onSome: point => this.headingTo(point, this.peakAt > this.at - 12 ? 0 : share)
			})
		)
	}

	private headingTo(to: {readonly x: number; readonly y: number}, share: number) {
		const far = Math.hypot(to.x - this.fromX, to.y - this.fromY)
		const long = far === 0 ? 1 : far
		return Math.atan2((to.x - this.fromX) / long + this.peakX * share, (this.fromY - to.y) / long - this.peakY * share)
	}

	// After a rest it takes more to be a flick.
	private get rested() {
		return this.reading !== READING.Free || this.phase === Phase.Charge
	}

	private isLanding(at: number) {
		return this.phase === Phase.Ask && at - this.born < 34 && this.far < 5 && this.speed < 0.3
	}

	// What it takes to be a flick just now, none while it can be none, and how fast it goes away from where it set out.
	private toFlick(at: number) {
		if (this.phase === Phase.Spent && (!this.rested || this.isAlongRim)) return Option.none()
		if (this.isLanding(at)) this.setOut()
		const speed = this.along(this.far)
		if (this.phase === Phase.Spent && this.isWayBack) return Option.none()
		return Option.some({...(this.rested ? feel.fight.flick.rested : feel.fight.flick.fresh), speed})
	}

	private stroke(at: number) {
		Option.map(this.toFlick(at), least => {
			const went = at - this.set
			if (this.far >= least.far && least.speed >= least.fast && went < feel.fight.open) {
				this.believe(at)
			} else if (this.phase === Phase.Ask && this.far > feel.fight.wander && went > feel.fight.open) {
				// It only wanders: no blow, until it rests and sets off again.
				this.say(Word.Drop, at)
				this.spend(at, this.heading)
			}
		})
	}

	private get isAlongRim() {
		const right = this.glass.edges.wide - 3
		return (this.fromX > right && this.x > right) || (this.fromX < 3 && this.x < 3)
	}

	// The way back of its last flick is nothing, until it went well past where that began.
	private get isWayBack() {
		const x = Math.sin(this.angle)
		const y = -Math.cos(this.angle)
		return (
			(this.x - this.fromX) * x + (this.y - this.fromY) * y < -0.7 * this.far &&
			(this.x - this.startX) * x + (this.y - this.startY) * y > -14
		)
	}

	// Between up and the sides it looks a little longer.
	private believe(at: number) {
		const edge = Math.abs(Math.abs(wrap(this.heading - this.glass.lean)) - feel.fight.up)
		if (this.far >= feel.fight.flick.fresh.far + feel.fight.doubt.far * clamp(1 - edge / feel.fight.doubt.wide)) {
			this.flick(at, this.heading)
		}
	}

	private spend(at: number, angle: number) {
		this.phase = Phase.Spent
		this.angle = angle
		this.startX = this.fromX
		this.startY = this.fromY
		this.calm = at
	}

	private flick(at: number, angle: number) {
		const off = wrap(angle - this.glass.lean)
		const up = Math.abs(off) < feel.fight.up
		this.spend(at, angle)
		this.reading = READING.Free
		if (!up) this.letGo(at)
		this.holds = up
		this.say(up ? Word.Parry : Word.Dodge, at, off)
	}

	private letGo(at: number) {
		if (this.holds) this.say(Word.Let, at)
	}

	private rest(at: number) {
		const quiet = this.still || at - this.at > 26 || this.speed < 0.07
		if (this.phase === Phase.Ask) {
			this.ask(at, {quiet})
		} else if (this.rested) {
			if (quiet) this.settle(at)
		} else if (at - this.saidAt > 50 && at - this.calm > (this.speed > 0.25 || this.fast ? 110 : 45)) {
			// Once it rested, the next stroke counts.
			this.setOut()
			this.reading = READING.First
		}
	}

	// Where it sets out from creeps after a resting thumb.
	private settle(at: number) {
		if (at - this.calm <= 45) return
		this.fromX += (this.x - this.fromX) * 0.15
		this.fromY += (this.y - this.fromY) * 0.15
		this.peak = 0
	}

	private ask(at: number, options: {readonly quiet: boolean}) {
		// A short stroke that ended before it was believed, the thumb still down.
		if (options.quiet && this.far >= 9 && this.peak > 0.3 && this.at - this.set < feel.fight.late) {
			this.flick(at, this.heading)
			return
		}
		// A stuck page sees time pass before it sees the thumb leave: more than one picture must agree.
		const holds = options.quiet || (this.far < 14 && this.speed < 0.09)
		if (at - this.born < feel.fight.charge || this.ticks <= 2 || !holds) return
		this.setOut()
		this.phase = Phase.Charge
		this.say(Word.Charge, at)
	}

	protected override left = (at: number, ending: typeof Ending.Type) => {
		if (this.phase === Phase.Spent) {
			this.letGo(at)
			this.glass.learn(this.angle)
		} else if (ending === 'taken') {
			this.letGo(at)
			this.say(Word.Drop, at)
		} else if (!this.still && this.isLateFlick()) {
			this.flick(at, this.headingBeforeLifting)
			this.letGo(at)
			this.glass.learn(this.angle)
		} else if (at - this.born < feel.fight.heavy) {
			this.say(Word.Cut, at)
		} else {
			if (this.phase === Phase.Ask) this.say(Word.Charge, at)
			this.say(Word.Heavy, at)
		}
	}

	private get isAtRim() {
		return this.x > this.glass.edges.wide - 4 || this.y > this.glass.edges.high - 4 || this.y < 4
	}

	// A flick that was over before it could be believed: it went on for more than a blink, was fast or ran off the glass.
	private isLateFlick() {
		const went = this.at - this.set
		const over: boolean = this.isAtRim
		if (went <= 16 && this.peak <= 0.6 && !over) return false
		if (this.phase !== Phase.Ask) return this.reached >= 9 && this.peak > 0.4 && went < 130
		return went < feel.fight.late && this.isGentleFlick(went, over ? 5 : 7.5)
	}

	private isGentleFlick(went: number, least: number) {
		return this.wholeReach() >= least && this.peak > (went < 130 ? 0.16 : 0.28)
	}

	// One that drifted before it set out is measured from where it landed.
	private wholeReach() {
		const whole = Math.hypot(this.x - this.landX, this.y - this.landY)
		if (this.reached >= 9 || whole <= 9.8) return this.reached
		this.fromX = this.landX
		this.fromY = this.landY
		return whole
	}
}

// How long a press was held before it is a loaded blow, for whoever shows it.
export function loadOf(finger: Finger, now: number) {
	return finger.phase === Phase.Charge ? clamp((now - finger.born - feel.fight.charge) / 700) : 0
}
