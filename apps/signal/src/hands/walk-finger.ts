// The walking thumb and the stick it draws: where it landed is the middle, and the middle comes along.
import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Glass} from './glass.ts'

import {clamp, larger, smaller} from '#rules/math.ts'
import {RUN} from '#rules/wire.ts'

// Points: nothing until the first, walking until the second, running until the third.
const DEAD = 3
const WALK = 27
const EDGE = 54
// Points past which he runs, back to which he goes on running, and how far the second middle stays behind.
const PAST = {least: 66, long: 92, most: 84} as const

export class Stick {
	x = 0
	y = 0

	private aimX = 0
	private aimY = 0
	private gone = {at: -Infinity, fromX: 0, fromY: 0, lost: false, x: 0, y: 0}

	aim(x: number, y: number) {
		this.aimX = x
		this.aimY = y
	}

	stop() {
		this.aimX = 0
		this.aimY = 0
		this.x = 0
		this.y = 0
	}

	forget() {
		this.stop()
		this.gone = {...this.gone, at: -Infinity}
	}

	// Lost for a blink or taken by the system, the thumb goes on from where it was: where its middle is then.
	resumes(landing: Landing) {
		const gone = this.gone
		const far = Math.hypot(landing.x - gone.x, landing.y - gone.y)
		const goesOn =
			landing.at - gone.at < (gone.lost ? 450 : 90) &&
			far < (gone.lost ? 90 : 30) &&
			far <= Math.hypot(landing.x - gone.fromX, landing.y - gone.fromY)
		if (!goesOn) this.stop()
		return {goesOn, x: gone.fromX + landing.x - gone.x, y: gone.fromY + landing.y - gone.y}
	}

	leave(gone: {
		readonly at: number
		readonly fromX: number
		readonly fromY: number
		readonly lost: boolean
		readonly x: number
		readonly y: number
	}) {
		this.gone = gone
		this.stop()
	}

	// Keep the origin for a returning thumb, never the movement.
	tick(ms: number) {
		const x = this.aimX - this.x
		const y = this.aimY - this.y
		const share =
			this.aimX === 0 && this.aimY === 0 ? 1 : 1 - Math.exp(-ms / (3 + 16 * Math.exp(-Math.hypot(x, y) * 14)))
		this.x += x * share
		this.y += y * share
	}
}

function roomOf(way: number, full: number) {
	return full / clamp(way, full * 0.41, full)
}

// Half at the end of walking, all at the end of running.
function paceOf(long: number) {
	if (long < DEAD) return 0
	return long < WALK ? 0.1 + (0.4 * (long - DEAD)) / (WALK - DEAD) : 0.5 + (0.5 * (long - WALK)) / (EDGE - WALK)
}

export class WalkFinger extends Finger {
	override phase: number = Phase.Stick
	private readonly stick: Stick
	private farX: number
	private farY: number
	private runs = false

	constructor(glass: Glass, landing: Landing, stick: Stick) {
		super(glass, landing)
		this.stick = stick
		const before = stick.resumes(landing)
		if (before.goesOn) {
			this.fromX = before.x
			this.fromY = before.y
			this.born = landing.at - 99
		}
		this.farX = this.fromX
		this.farY = this.fromY
		this.steer(0, 0)
	}

	protected override carry(x: number, y: number) {
		this.fromX += x - this.x
		this.fromY += y - this.y
		this.farX += x - this.x
		this.farY += y - this.y
	}

	protected override goes = (dx: number, dy: number) => {
		this.steer(dx, dy)
	}

	private steer(dx: number, dy: number) {
		// A landing thumb flattens and slides a little: no wish to walk.
		if (this.at - this.born < 34 && this.far < 5 && this.speed < 0.3) {
			this.fromX = this.x
			this.fromY = this.y
			this.farX = this.x
			this.farY = this.y
		}
		this.meet(dx, dy)
		const x = this.x - this.fromX
		const y = this.y - this.fromY
		const way = this.wayFrom(this.fromX, this.fromY, EDGE)
		const long = Math.hypot(way.x, way.y)
		const past = larger(0, 1 - EDGE / larger(long, 1e-9))
		this.fromX += x * past
		this.fromY += y * past
		const share = (this.pushes() ? RUN : paceOf(smaller(long, EDGE))) / (long > 0 ? long : 1)
		this.stick.aim(way.x * share, -way.y * share)
	}

	// Points from a middle to the thumb. Beside an edge of the glass less way is enough.
	private wayFrom(fromX: number, fromY: number, full: number) {
		const x = this.x - fromX
		const y = this.y - fromY
		const wide = x < 0 ? fromX - this.glass.edges.left - 6 : this.glass.edges.wide - fromX
		const high = y < 0 ? fromY - this.glass.edges.top - 6 : this.glass.edges.high - this.glass.edges.low - 6 - fromY
		return {x: x * roomOf(wide, full), y: y * roomOf(high, full)}
	}

	// Clearly past the edge of the stick, seen from a middle that comes along later than the stick's own.
	private pushes() {
		const way = this.wayFrom(this.farX, this.farY, PAST.long)
		const long = Math.hypot(way.x, way.y)
		this.runs = long > (this.runs ? PAST.least : PAST.most)
		const past = larger(0, 1 - PAST.long / larger(long, 1e-9))
		this.farX += (this.x - this.farX) * past
		this.farY += (this.y - this.farY) * past
		return this.runs
	}

	// Turning back is meant at once: the middle comes to meet the thumb, the second one faster, so the run ends first.
	private meet(dx: number, dy: number) {
		const x = this.x - this.fromX
		const y = this.y - this.fromY
		const long = Math.hypot(x, y)
		const back = long > 0 ? -(dx * x + dy * y) / long : 0
		if (back <= 0 || this.speed <= 0.22) return
		const share = smaller(back * 0.75, long) / long
		this.fromX += x * share
		this.fromY += y * share
		const farX = this.x - this.farX
		const farY = this.y - this.farY
		const far = Math.hypot(farX, farY)
		const pull = far > 0 ? smaller(back * 2.4, far) / far : 0
		this.farX += farX * pull
		this.farY += farY * pull
	}

	protected override left = (at: number, options: {readonly lost: boolean}) => {
		this.stick.leave({
			at,
			fromX: this.fromX,
			fromY: this.fromY,
			lost: options.lost || this.x < 8 || this.y > this.glass.edges.high - 8,
			x: this.x,
			y: this.y
		})
	}
}
