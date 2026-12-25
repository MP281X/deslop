// The computer's thumb, and what it takes to look ahead: a rider in its head that tries things out.
import {Number, Option} from 'effect'

import {Rider} from './rider.ts'

import type {Giant} from '#giants/giant.ts'
import type {Ground} from '#land/ground.ts'
import type {Drive, Steering} from '#steering/drive.ts'

const STEP = 1 / 30
// How good it is to come down on a soft cap, into the wind or into water, as if that were a slope.
const SOFT = {cap: -0.6, water: -0.3, wind: -0.8} as const
// The longest flight it thinks through, in steps.
const LONGEST = 240
// The ways up it tries, in thirtieths.
const UPS = [30, 34, 26, 38, 22]
const ANY: Least = {gain: -Infinity, steps: 0}

// How much faster up than before, and how many steps in the air.
export type Least = {readonly gain: number; readonly steps: number}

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
		this.ghost.knack = rider.knack
		this.ghost.did = Option.none()
		return this.ghost
	}

	// The rider in its head rides on until it lands, or the time is up; says how many steps that took. The giants in sight pull at it.
	private fall(most: number, giants: readonly Giant[] = []) {
		const flight = {steps: 0}
		this.near = 99
		while (this.ghost.air && !this.meets() && flight.steps < most) {
			this.ghost.begin(STEP)
			this.drive.step(STEP)
			flight.steps += 1
			for (const giant of giants) {
				giant.draw(this.ghost, STEP)
				this.near = Number.min(this.near, giant.away(this.ghost))
			}
		}
		return flight.steps
	}

	// Something takes the rider before it lands.
	private meets() {
		return this.ghost.wet || Option.isSome(this.ghost.wind) || Option.contains(this.ghost.did, 'cap')
	}

	// How steep it is where it came down.
	private ends() {
		if (Option.contains(this.ghost.did, 'cap')) return SOFT.cap
		if (Option.isSome(this.ghost.wind)) return SOFT.wind
		if (this.ghost.wet) return SOFT.water
		return this.ghost.air ? 0 : this.land.slope(this.ghost.x, this.ghost.s)
	}

	// Whether to hold: it tries both and takes the one that comes down on a falling slope, or meets the heart.
	holds(rider: Rider, next: Giant) {
		if (rider.wet || Option.isSome(rider.wind)) return false
		if (!rider.air) return this.land.slope(rider.x, rider.s + rider.vs * 0.05) < -0.04
		if (this.land.height(rider.x, rider.s + rider.vs * 0.4) < this.land.water(rider.s)) return rider.vy < 5
		const giants = next.s - rider.s < 95 && rider.sure ? [next] : []
		this.imagine(rider).hold = true
		this.fall(90, giants)
		const heldNear = this.near
		const held = this.ends()
		this.imagine(rider).hold = false
		this.fall(90, giants)
		const free = this.ends()
		// Better taken than landed.
		const isTaken = this.meets() && free < held
		if (Number.min(heldNear, this.near) < 14) return this.near > 6 && heldNear < this.near
		return !isTaken && held < -0.2 && (free > -0.15 || held < -0.35)
	}

	// How steep it is where this rider comes down when thrown up so fast, 9 when less comes of it than `least`.
	private tries(rider: Rider, up: number, least: Least) {
		if (up < rider.vy + least.gain) return 9
		this.imagine(rider).hold = false
		this.ghost.launch(up)
		return this.fall(LONGEST) < least.steps ? 9 : this.ends()
	}

	// Up into the air about so fast, and always so that you come down on a falling slope. What is `least` has to come of it, or nothing happens at all.
	launch(rider: Rider, high: number, least: Least = ANY) {
		const best = {slope: 9, up: 0}
		for (const share of UPS) {
			const up = ((high * share) / 30) * rider.feel.spring
			const slope = this.tries(rider, up, least)
			if (slope < best.slope - 0.02) {
				best.slope = slope
				best.up = up
			}
			if (slope < -0.3) break
		}
		if (best.up > 0) rider.launch(best.up)
		return best.up > 0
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
