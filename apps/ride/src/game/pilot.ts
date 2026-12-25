// The computer's thumb, and what it takes to look ahead: a rider in its head that tries things out.
import {Array, Number, Option, pipe} from 'effect'

import {Rider} from './rider.ts'

import type {Giant} from '#giants/giant.ts'
import type {Ground} from '#land/ground.ts'
import type {Drive, Steering} from '#steering/drive.ts'

const STEP = 1 / 30
// How the thumb goes on from now: up, down, down later, or down and soon up again.
type Plan = {readonly isDown: boolean; readonly until: number}
const PLANS: readonly Plan[] = [
	{isDown: false, until: 9},
	{isDown: true, until: 9},
	...Array.makeBy(12, n => ({isDown: false, until: 0.1 * Number.increment(n)})),
	{isDown: true, until: 0.2},
	{isDown: true, until: 0.45}
]

export class Pilot {
	// The rider in its head, left where the last try ended.
	readonly ghost = new Rider(0, 0, 0)
	private near = 99
	private drive: Drive
	private readonly land: Ground

	constructor(steering: Steering, land: Ground) {
		this.land = land
		this.drive = steering.drive(this.ghost, land)
	}

	steer(steering: Steering) {
		this.drive = steering.drive(this.ghost, this.land)
	}

	private imagine(rider: Rider) {
		this.ghost.copy(rider)
		return this.ghost
	}

	// The rider in its head rides on until it lands, or the time is up; says how many steps that took. The giants in sight pull at it.
	private fall(most: number, giants: readonly Giant[] = []) {
		const flight = {steps: 0}
		this.near = 99
		while (this.ghost.air && flight.steps < most) {
			this.drive.step(STEP)
			flight.steps += 1
			for (const giant of giants) {
				giant.draw(this.ghost, STEP)
				this.near = Number.min(this.near, giant.away(this.ghost))
			}
		}
		return flight.steps
	}

	// How steep it is where it came down.
	private ends() {
		return this.ghost.air ? 0 : this.land.slope(this.ghost.x, this.ghost.s)
	}

	// Whether to hold: it tries both and takes the one that comes down on a falling slope, or meets the heart.
	holds(rider: Rider, next: Giant) {
		if (!rider.air) return this.land.slope(rider.x, rider.s + rider.vs * 0.05) < -0.04
		const giants = next.s - rider.s < 95 && rider.sure && !next.isTrial ? [next] : []
		this.imagine(rider).hold = true
		this.fall(90, giants)
		const heldNear = this.near
		const held = this.ends()
		this.imagine(rider).hold = false
		this.fall(90, giants)
		const free = this.ends()
		if (Number.min(heldNear, this.near) < 14) return this.near > 6 && heldNear < this.near
		return held < -0.2 && (free > -0.15 || held < -0.35)
	}

	// For whoever goes for the heart: the giant says when, or it tries a few plans against the giant as it stands and takes the first that breaks it.
	hunts(rider: Rider, next: Giant) {
		return pipe(
			next.thumb(rider),
			Option.orElse(() => (next.isTrial && next.s - rider.s < 115 ? this.plan(rider, next) : Option.none())),
			Option.getOrElse(() => this.holds(rider, next))
		)
	}

	private plan(rider: Rider, giant: Giant) {
		const isUphill = !rider.air && this.land.slope(rider.x, rider.s) > 0
		return pipe(
			PLANS,
			// Uphill a press only brakes.
			Array.findFirst(plan => !(isUphill && plan.isDown) && this.breaks(rider, giant, plan)),
			Option.map(plan => plan.isDown)
		)
	}

	private breaks(rider: Rider, giant: Giant, plan: Plan) {
		const ghost = this.imagine(rider)
		const end = {isOver: false, step: 0}
		while (!end.isOver && end.step < 62) {
			ghost.hold = plan.isDown !== end.step * STEP >= plan.until
			this.drive.step(STEP)
			// Which side is another question: it is where the heart is.
			ghost.x = giant.target(ghost, ghost.x)
			const met = giant.meet(ghost, STEP)
			if (met === 'breaks') return true
			end.isOver = met === 'bounces' || met === 'passes' || ghost.s > giant.s + 40
			end.step += 1
		}
		return false
	}

	// Up from a friend's shoulders, and always so that you come down on a falling slope.
	launch(rider: Rider) {
		const best = {slope: 9, up: 30}
		rider.nudge(Number.max(rider.vs, 45) + 7 - rider.vs, 0, 0)
		for (const up of [30, 34, 26, 38, 22]) {
			rider.launch(up)
			this.imagine(rider).hold = false
			this.fall(90)
			const slope = this.ends()
			if (slope < best.slope - 0.02) {
				best.slope = slope
				best.up = up
			}
			if (slope < -0.3) break
		}
		rider.launch(best.up)
	}

	// Seconds until this rider lands; the ghost shows where.
	landing(rider: Rider) {
		this.imagine(rider)
		return this.fall(60) * STEP
	}

	// Where you would come down if you pressed now.
	below(rider: Rider) {
		const ghost = this.imagine(rider)
		ghost.hold = true
		ghost.thrown = 9
		this.fall(40)
		return ghost
	}
}
