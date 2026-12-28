// The walking thumb and the stick it draws: where it landed is the middle, and the middle comes along.
import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Glass} from './glass.ts'

import {clamp, larger, smaller} from '#rules/math.ts'

// Points: nothing until the first, walking until the second, running until the third.
const DEAD = 3
const WALK = 27
const RUN = 54

export class Stick {
	x = 0
	y = 0

	private aimX = 0
	private aimY = 0
	// When a thumb last landed beside another one.
	private both = -Infinity
	// Until when he still walks after the thumb left.
	private ghost = 0
	private gone = {at: -Infinity, fromX: 0, fromY: 0, lost: false, x: 0, y: 0}

	aim(x: number, y: number) {
		this.aimX = x
		this.aimY = y
	}

	stop() {
		this.ghost = 0
		this.aimX = 0
		this.aimY = 0
		this.x = 0
		this.y = 0
	}

	forget() {
		this.stop()
		this.gone = {...this.gone, at: -Infinity}
	}

	pair(at: number) {
		this.both = at
	}

	// Lost for a blink or taken by the system, the thumb goes on from where it was: where its middle is then.
	resumes(landing: Landing) {
		const gone = this.gone
		const far = Math.hypot(landing.x - gone.x, landing.y - gone.y)
		const goesOn =
			landing.at - gone.at < (gone.lost ? 450 : 90) &&
			far < (gone.lost ? 90 : 30) &&
			far <= Math.hypot(landing.x - gone.fromX, landing.y - gone.fromY)
		if (goesOn) this.ghost = 0
		else this.stop()
		return {goesOn, x: gone.fromX + landing.x - gone.x, y: gone.fromY + landing.y - gone.y}
	}

	leave(gone: {
		readonly age: number
		readonly at: number
		readonly fromX: number
		readonly fromY: number
		readonly lost: boolean
		readonly x: number
		readonly y: number
	}) {
		this.gone = gone
		// One hand alone must leave walking to strike: the step is finished meanwhile.
		if (gone.lost) this.ghost = gone.at + 90
		else if (gone.at - this.both > 6000 && gone.age > 250) this.ghost = gone.at + 160
		else this.stop()
	}

	// A trembling thumb is steadied, a decided one followed at once.
	tick(at: number, ms: number) {
		if (this.ghost > 0 && at > this.ghost) {
			this.ghost = 0
			this.aim(0, 0)
		}
		const x = this.aimX - this.x
		const y = this.aimY - this.y
		const share =
			this.aimX === 0 && this.aimY === 0 ? 1 : 1 - Math.exp(-ms / (3 + 16 * Math.exp(-Math.hypot(x, y) * 14)))
		this.x += x * share
		this.y += y * share
	}
}

// Beside an edge of the glass less way is enough.
function roomOf(way: number) {
	return RUN / clamp(way, 22, RUN)
}

// Half at the end of walking, all at the end of running.
function paceOf(long: number) {
	if (long < DEAD) return 0
	return long < WALK ? 0.1 + (0.4 * (long - DEAD)) / (WALK - DEAD) : 0.5 + (0.5 * (long - WALK)) / (RUN - WALK)
}

export class WalkFinger extends Finger {
	override phase: number = Phase.Stick
	private readonly stick: Stick

	constructor(glass: Glass, landing: Landing, stick: Stick) {
		super(glass, landing)
		this.stick = stick
		const before = stick.resumes(landing)
		if (before.goesOn) {
			this.fromX = before.x
			this.fromY = before.y
			this.born = landing.at - 99
		}
		this.steer(0, 0)
	}

	protected override carry(x: number, y: number) {
		this.fromX += x - this.x
		this.fromY += y - this.y
	}

	protected override goes = (dx: number, dy: number) => {
		this.steer(dx, dy)
	}

	private steer(dx: number, dy: number) {
		// A landing thumb flattens and slides a little: no wish to walk.
		if (this.at - this.born < 34 && this.far < 5 && this.speed < 0.3) {
			this.fromX = this.x
			this.fromY = this.y
		}
		this.meet(dx, dy)
		const x = this.x - this.fromX
		const y = this.y - this.fromY
		const wide = x < 0 ? this.fromX - this.glass.edges.left - 6 : this.glass.edges.wide - this.fromX
		const high =
			y < 0 ? this.fromY - this.glass.edges.top - 6 : this.glass.edges.high - this.glass.edges.low - 6 - this.fromY
		const long = Math.hypot(x * roomOf(wide), y * roomOf(high))
		const past = larger(0, 1 - RUN / larger(long, 1e-9))
		this.fromX += x * past
		this.fromY += y * past
		const share = paceOf(smaller(long, RUN)) / (long > 0 ? long : 1)
		this.stick.aim(x * roomOf(wide) * share, -y * roomOf(high) * share)
	}

	// Turning back is meant at once: the middle comes to meet the thumb.
	private meet(dx: number, dy: number) {
		const x = this.x - this.fromX
		const y = this.y - this.fromY
		const long = Math.hypot(x, y)
		const back = long > 0 ? -(dx * x + dy * y) / long : 0
		if (back <= 0 || this.speed <= 0.22) return
		const share = smaller(back * 0.75, long) / long
		this.fromX += x * share
		this.fromY += y * share
	}

	protected override left = (at: number, options: {readonly lost: boolean}) => {
		this.stick.leave({
			age: at - this.born,
			at,
			fromX: this.fromX,
			fromY: this.fromY,
			lost: options.lost || this.x < 8 || this.y > this.glass.edges.high - 8,
			x: this.x,
			y: this.y
		})
	}
}
