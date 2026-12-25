// Water. Come down steeply, thumb down, and you go under: there the thumb still pulls down, and letting go shoots you up and out. Come down flat with the thumb up and you skip like a stone.
import {Array, Number, Option} from 'effect'

import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import {clamp} from '#rig/space.ts'

// How fast a swimmer is at least.
const SLOWEST = 36

export class Swim {
	private readonly rider: Rider
	private readonly land: Ground

	constructor(rider: Rider, land: Ground) {
		this.rider = rider
		this.land = land
	}

	// A white spring throws a swimmer out higher.
	private isThrown() {
		return Array.some(
			this.land.things(this.rider.s).springs,
			spring => (spring.s - this.rider.s) ** 2 * 0.6 + (spring.x - this.rider.x) ** 2 < spring.r ** 2
		)
	}

	arrive() {
		this.rider.wet = this.rider.air && this.rider.y < this.land.water(this.rider.s) - 0.1
	}

	// From the air or off a shore, into water that stands so high.
	enter(level: number) {
		const speed = this.rider.speed()
		if (this.rider.air && !this.rider.hold && this.rider.vy > -0.4 * this.rider.vs && speed > 30) {
			this.rider.y = level
			this.rider.vy = Math.abs(this.rider.vy) * 0.55 + (this.isThrown() ? 30 : 3.5)
			this.rider.vs *= 0.985
			this.rider.did = Option.some('skip')
			return
		}
		const isSteep = this.rider.air && this.rider.vy < -0.34 * this.rider.vs
		this.rider.along = Number.max(SLOWEST, speed) + (isSteep ? 5 : 0)
		this.rider.air = true
		this.rider.wet = true
		this.rider.did = Option.some('dive')
	}

	step(dt: number) {
		const level = this.land.water(this.rider.s)
		const isThrown = this.isThrown()
		const now = Math.atan2(this.rider.vy, this.rider.vs)
		const down = this.rider.hold ? -0.85 : 0.66
		const angle = now + clamp((isThrown ? 1 : down) - now, -1.7 * dt, (isThrown ? 6 : 2.9) * dt)
		this.rider.along = Number.max(this.rider.along, Number.max(SLOWEST, this.rider.speed()))
		if (isThrown) this.rider.along = Number.min(86, this.rider.along + 70 * dt)
		// With the thumb up it gets faster on the way up.
		if (!this.rider.hold && angle > 0 && this.rider.along < 82) this.rider.along += 13 * dt
		this.rider.along *= 1 - (this.rider.hold ? 0.24 : 0.07) * dt
		// Water brakes who is faster than this.
		if (!isThrown) this.rider.along -= Number.max(0, this.rider.along - 74) * 5 * dt
		this.rider.vs = Math.cos(angle) * this.rider.along
		this.rider.vy = Math.sin(angle) * this.rider.along
		this.rider.s += this.rider.vs * dt
		this.rider.y += this.rider.vy * dt
		this.touch(level)
		if (!this.rider.wet || this.rider.y <= level - 0.35 || this.rider.vy <= 0) return
		this.rider.wet = false
		this.rider.y = Number.max(this.rider.y, level)
		this.rider.did = Option.some('leap')
	}

	// The bed carries you on, and up onto the shore.
	private touch(level: number) {
		const bed = this.land.height(this.rider.x, this.rider.s) + 0.4
		if (this.rider.y >= bed) return
		if (level - bed < 1.2) {
			this.rider.y = bed - 0.4
			this.rider.air = false
			this.rider.wet = false
			return
		}
		this.rider.y = bed
		const rise = this.land.height(this.rider.x, Number.increment(this.rider.s)) - bed + 0.8
		this.rider.vy = Number.max(this.rider.vy, this.rider.vs * clamp(rise, 0.02, 1.2))
	}
}
