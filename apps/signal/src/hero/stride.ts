// The legs: how far along its stride a figure is, on the way and on guard.
import {Number} from 'effect'

import {PART} from './row.ts'
import type {Clip, Motion, Row} from './row.ts'

import {clamp, lerp, soft} from '#rules/math.ts'

// Seconds a sharp turn shows.
const TURNS = 0.475
// Parts of a row that change sides when a turn is taken the other way.
const SIDED = [PART.hips, PART.pelvis, PART.pelvis + 2, PART.chest, PART.chest + 2, PART.head, PART.head + 2]

export type Going = {
	// Ahead and to the left of where the body faces, and how fast in all.
	readonly ahead: number
	readonly aside: number
	readonly dt: number
	readonly speed: number
}

function part(value: number) {
	return value - Math.floor(value)
}

export class Stride {
	// Seconds since it began to run, and since the last sharp turn.
	private ran = 0
	private turned = 9
	private turnSign = 0
	// How much the legs walk on guard, and which way.
	private drive = 0
	private readonly motion: Motion
	private phase = 0
	private route: Clip = 'forward'
	private routeBefore: Clip = 'forward'
	private routeFade = 0

	constructor(motion: Motion) {
		this.motion = motion
	}

	reset() {
		this.phase = 0
		this.drive = 0
		this.turned = 9
	}

	// Notes a sharp turn on the way.
	turn(angle: number, speed: number, dt: number) {
		this.turned += dt
		if (speed <= 2.1 || Math.abs(angle) <= 0.64 || this.turned <= 0.35) return
		this.turned = 0
		this.turnSign = Math.sign(angle)
	}

	begin(ran: number) {
		this.ran = ran
	}

	rest(time: number) {
		return this.motion.sample('idle', part(time / 6.6))
	}

	run(going: Going) {
		this.ran += going.dt
		this.phase = part(this.phase + (going.speed * going.dt) / lerp(2.48, 3.54, soft(going.speed, 2.7, 6.7)))
		const row = this.motion.sample('run', this.phase)
		if (this.ran < 0.42) {
			row.blend(this.motion.sample('start', this.ran / 0.42), 0.81 * (1 - soft(this.ran, 0.154, 0.42)))
		}
		if (this.turned < TURNS) {
			const turn = this.motion.sample('turn', this.turned / TURNS)
			if (this.turnSign < 0) {
				for (const index of SIDED) turn.set(index, -turn.read(index))
			}
			const share = soft(this.turned, 0, 0.097) * (1 - soft(this.turned, 0.236, TURNS))
			row.blend(turn, share * 0.92, [PART.hips, PART.feet])
			row.blend(turn, share * 0.47, [PART.elbows, PART.blade])
		}
		return row
	}

	walk(going: Going) {
		this.phase = part(this.phase + (Number.max(0.65, going.speed) * going.dt) / 1.52)
		const row = this.motion.sample('walk', this.phase)
		const long = clamp(going.speed / 0.78, 0.4, 1)
		row.set(PART.feet + 2, row.read(PART.feet + 2) * long)
		row.set(PART.feet + 11, row.read(PART.feet + 11) * long)
		return row
	}

	// Whoever only walked has nothing to brake.
	stop(since: number, time: number) {
		return this.ran > 0 ? this.motion.sample('stop', since / 0.76) : this.rest(time)
	}

	// The legs keep running under a blow struck on the way.
	under(row: Row, going: Going) {
		if (going.speed <= 1.1) return
		this.phase = part(this.phase + (going.dt * going.speed) / 3.54)
		const run = this.motion.sample('run', this.phase)
		row.blend(run, 0.83, [PART.feet, PART.elbows])
		row.blend(run, 0.3, [PART.hips, PART.pelvis])
	}

	guard(time: number) {
		const row = this.motion.sample('guard', part(time / 3))
		row.put(PART.hand, [-0.061, 1.097, 0.516])
		return row
	}

	// Steps around the enemy, both hands on the handle. How much of them shows.
	circle(row: Row, going: Going) {
		this.drive += clamp((going.speed > 0.14 ? 1 : 0) - this.drive, -going.dt * 6, going.dt * 7)
		if (this.drive <= 0.001) return this.drive
		const isAside = Math.abs(going.aside) > Math.abs(going.ahead)
		this.phase = part(this.phase + (Number.max(0.58, going.speed) * going.dt) / (isAside ? 0.883 : 1.206))
		const straight = going.ahead > 0 ? 'forward' : 'back'
		const route = isAside ? 'right' : straight
		if (route !== this.route && going.speed > 0.14) {
			this.routeBefore = this.route
			this.route = route
			this.routeFade = 1
		}
		const isLeft = this.route === 'right' && going.aside > 0
		const step = this.motion.sample(this.route, isLeft ? part(1 - this.phase) : this.phase)
		if (this.routeFade > 0) {
			step.blend(this.motion.sample(this.routeBefore, this.phase), this.routeFade)
			this.routeFade = Number.max(0, this.routeFade - 6 * going.dt)
		}
		row.blend(step, this.drive)
		return this.drive
	}
}
