// A road of wind. Thumb up inside it and it takes you along, up and round; thumb down and you drop out of it at once.
import {Number, Option} from 'effect'

import {RISES} from '#game/rider.ts'
import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import type {Wind} from '#land/land.ts'
import {clamp} from '#rig/space.ts'

export class Winds {
	private readonly rider: Rider
	private readonly land: Ground

	constructor(rider: Rider, land: Ground) {
		this.rider = rider
		this.land = land
	}

	private meets(wind: Wind) {
		return (
			Number.between(this.rider.s, {maximum: wind.to - 12, minimum: wind.from}) &&
			Math.abs(this.rider.x - wind.x(this.rider.s)) < 6 &&
			Math.abs(this.rider.y - wind.y(this.rider.s)) < 15
		)
	}

	arrive() {
		this.rider.wind = Option.filter(this.rider.wind, wind => {
			this.rider.beside = this.rider.x - wind.x(this.rider.s)
			return this.rider.air && !this.rider.hold && Number.between(this.rider.s, {maximum: wind.to, minimum: wind.from})
		})
	}

	// Into one that is here, for who flies with the thumb up and was not thrown just now. Says whether there was one.
	enter() {
		if (this.rider.hold || this.rider.thrown < RISES) return false
		for (const wind of this.land.things(this.rider.s).winds) {
			if (this.meets(wind)) {
				this.rider.wind = Option.some(wind)
				this.rider.beside = clamp(this.rider.x - wind.x(this.rider.s), -4.5, 4.5)
				this.rider.did = Option.some('wind')
				return true
			}
		}
		return false
	}

	// Says whether it still carries the rider.
	carries(dt: number) {
		return Option.exists(this.rider.wind, wind => {
			const isUp = this.rider.air && !this.rider.hold
			if (isUp && this.rider.s <= wind.to) {
				this.ride(wind, dt)
				return true
			}
			// Off its end one flies on a little higher.
			if (isUp) this.rider.vy = Number.max(this.rider.vy, 0) + 9
			this.rider.wind = Option.none()
			return false
		})
	}

	private ride(wind: Wind, dt: number) {
		// Nobody steers in here, and nothing of it is left over for afterwards.
		this.rider.aim = 0
		this.rider.pushed = 0
		const pull = Number.min(1, dt * 5.5)
		this.rider.vs += clamp(78 - this.rider.vs, -26 * dt, 26 * dt)
		this.rider.s += this.rider.vs * dt
		const right = (wind.x(this.rider.s) + this.rider.beside - this.rider.x) * pull
		const up = (wind.y(this.rider.s) - this.rider.y) * pull
		this.rider.x += right
		// Beside its middle it may come close to a wall: over that, not through.
		this.rider.y = Number.max(this.rider.y + up, Number.increment(this.land.height(this.rider.x, this.rider.s)))
		const share = Number.min(1, dt * 10)
		this.rider.vx += (right / dt - this.rider.vx) * share
		this.rider.vy += (up / dt - this.rider.vy) * share
	}
}
