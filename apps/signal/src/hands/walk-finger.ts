// The walking thumb and the stick it draws: keep the landing point through a whole turn.
import {Finger, Phase} from './finger.ts'
import type {Landing} from './finger.ts'
import type {Edges, Glass} from './glass.ts'

import {clamp, larger, smaller} from '#rules/math.ts'
import {RUN} from '#rules/wire.ts'

// Points: nothing until the first, walking until the second, running until the third.
const DEAD = 3
const WALK = 27
const EDGE = 54
// Points past which he runs, back to which he goes on running, and the reach used beside the glass edge.
const PAST = {least: 66, long: 92, most: 84} as const

export class Stick {
	x = 0
	y = 0

	private aimX = 0
	private aimY = 0
	private gone = {at: -Infinity, fromX: 0, fromY: 0, lost: false, runs: false, x: 0, y: 0}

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

	// Lost for a blink, taken by the system, or a quick thumb regrip while sprinting: keep origin and sprint state.
	resumes(landing: Landing) {
		const gone = this.gone
		const far = Math.hypot(landing.x - gone.x, landing.y - gone.y)
		const regripMs = gone.runs ? 240 : 120
		const regripFar = gone.runs ? 56 : 32
		const goesOn =
			landing.at - gone.at < (gone.lost ? 450 : regripMs) &&
			far < (gone.lost ? 90 : regripFar) &&
			far <= Math.hypot(landing.x - gone.fromX, landing.y - gone.fromY) + (gone.runs ? 12 : 0)
		if (!goesOn) this.stop()
		return {goesOn, runs: goesOn && gone.runs, x: gone.fromX + landing.x - gone.x, y: gone.fromY + landing.y - gone.y}
	}

	leave(gone: {
		readonly at: number
		readonly fromX: number
		readonly fromY: number
		readonly lost: boolean
		readonly runs: boolean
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
	return long < WALK ? 0.1 + (0.4 * (long - DEAD)) / (WALK - DEAD) : 0.5 + (0.5 * (long - WALK)) / (EDGE - WALK)
}

export class WalkFinger extends Finger {
	override phase: number = Phase.Stick
	private readonly stick: Stick
	private runs = false

	constructor(glass: Glass, landing: Landing, stick: Stick) {
		super(glass, landing)
		this.stick = stick
		const before = stick.resumes(landing)
		if (before.goesOn) {
			this.pivot(before.x, before.y, landing.x, landing.y)
			this.runs = before.runs
			this.born = landing.at - 99
		}
		this.steer()
	}

	protected override carry(x: number, y: number) {
		this.pivot(this.fromX + x - this.x, this.fromY + y - this.y, x, y)
	}

	// A regrip or fold may translate the old centre past an edge. Leave room to stop and reverse,
	// but never push the centre past a thumb that is already against the glass edge.
	private pivot(fromX: number, fromY: number, x: number, y: number) {
		const edges: Edges = this.glass.edges
		this.fromX = clamp(fromX, smaller(x, edges.left + 16), larger(x, edges.wide - edges.right - 16))
		this.fromY = clamp(fromY, smaller(y, edges.top + 16), larger(y, edges.high - edges.low - 16))
	}

	protected override goes = () => {
		this.steer()
	}

	private steer() {
		const x = this.x - this.fromX
		const y = this.y - this.fromY
		const length = Math.hypot(x, y)
		// Ignore a landing thumb flattening without moving the pivot under it.
		if (length < DEAD || (this.at - this.born < 34 && length < 5 && this.speed < 0.3)) {
			this.runs = false
			this.stick.aim(0, 0)
			return
		}
		// Less travel is enough near an edge, but the bearing is always the thumb's.
		const edges: Edges = this.glass.edges
		const wide = x < 0 ? this.fromX - edges.left - 6 : edges.wide - edges.right - this.fromX
		const high = y < 0 ? this.fromY - edges.top - 6 : edges.high - edges.low - 6 - this.fromY
		function reach(full: number) {
			return Math.hypot(x * roomOf(wide, full), y * roomOf(high, full))
		}
		this.runs = reach(PAST.long) > (this.runs ? PAST.least : PAST.most)
		const share = (this.runs ? RUN : paceOf(smaller(reach(EDGE), EDGE))) / length
		this.stick.aim(x * share, -y * share)
	}

	protected override left = (at: number, options: {readonly lost: boolean}) => {
		this.stick.leave({
			at,
			fromX: this.fromX,
			fromY: this.fromY,
			lost: options.lost || this.x < 8 || this.y > this.glass.edges.high - 8,
			runs: this.runs,
			x: this.x,
			y: this.y
		})
	}
}
