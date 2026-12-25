// Soft caps: whoever touches one is thrown up, the harder they come the higher. No clean slope needed.
import {Number, Option} from 'effect'

import {TOP} from '#game/rider.ts'
import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import type {Cap} from '#land/land.ts'
import {clamp} from '#rig/space.ts'

export class Caps {
	private readonly rider: Rider
	private readonly land: Ground

	constructor(rider: Rider, land: Ground) {
		this.rider = rider
		this.land = land
	}

	private touches(cap: Cap) {
		return (
			Math.hypot(cap.s - this.rider.s, cap.x - this.rider.x) < cap.r &&
			Number.between(this.rider.y, {maximum: cap.y + 0.2, minimum: cap.y - 9})
		)
	}

	private toss(cap: Cap) {
		// Whoever comes in below the top gets that much more, and still flies as high.
		const below = Number.max(0, cap.y - this.rider.y)
		this.rider.vy = clamp(9 - Number.min(0, this.rider.vy) * 0.72, 21, 41) + below
		this.rider.vs = Number.min(TOP, Number.max(this.rider.vs, 42) + 9)
		this.rider.air = true
		this.rider.thrown = 0
		this.rider.squash = 0.9
		this.rider.did = Option.some('cap')
	}

	step() {
		if (this.rider.thrown < 0.3 || (this.rider.air && this.rider.vy > 6)) return
		for (const cap of this.land.things(this.rider.s).caps) {
			if (this.touches(cap)) {
				this.toss(cap)
				return
			}
		}
	}
}
