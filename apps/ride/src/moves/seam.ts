// The bright band in the ground. On it hills cost you nothing: it carries you up what would have slowed you, and catches you softly wherever you come down. It winds left and right, so you have to steer to stay on it.
import {Option} from 'effect'

import {TOP} from '#game/rider.ts'
import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import {clamp} from '#rig/space.ts'

// How far to each side of its middle it carries.
const HALF = 3.4

export class Seam {
	private readonly rider: Rider
	private readonly land: Ground

	constructor(rider: Rider, land: Ground) {
		this.rider = rider
		this.land = land
	}

	isOn() {
		return this.land.glow(this.rider.s) > 0.5 && Math.abs(this.land.seam(this.rider.s) - this.rider.x) < HALF
	}

	arrive() {
		if (!this.rider.air) this.rider.isLit = this.isOn()
	}

	// Says whether it carries the rider now.
	carries(dt: number) {
		const isOn = this.isOn()
		if (isOn && !this.rider.isLit) {
			this.rider.along += clamp(TOP - this.rider.along, 0, 7)
			this.rider.did = Option.some('seam')
		}
		this.rider.isLit = isOn
		if (!isOn) return false
		if (this.rider.along < TOP) this.rider.along += 60 * dt
		// Without a thumb to a side it keeps you a little.
		if (Math.abs(this.rider.aim) < 0.5) {
			this.rider.nudge(0, clamp(this.land.seam(this.rider.s) - this.rider.x, -2, 2) * 6 * dt, 0)
		}
		return true
	}
}
