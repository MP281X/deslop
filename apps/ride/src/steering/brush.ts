// Drag, and a thumb that moves only steers: one that rests is heavy, and dives.
import {Number} from 'effect'

import {Drag, ROLL} from './drag.ts'
import type {Steering} from './drive.ts'

import {VariantId} from '#room/contract.ts'

class Brush extends Drag {
	override readonly isFree = true
	private isDown = false
	// It moved on purpose since it came down, and the seconds since it last did.
	private isSliding = false
	private still = 0
	// How fast it would rise if the thumb had never come down.
	private free = 0

	override press(left: number, right: number) {
		super.press(left, right)
		this.isDown = true
		this.isSliding = false
		this.free = this.rider.vy
	}

	override slide(right: number, down: number, at: number) {
		super.slide(right, down, at)
		if (Math.abs(this.speed) < 70 || Math.abs(right) < ROLL) return
		// It came down to steer: the dive of its first moment never was.
		if (!this.isSliding && Number.between(this.free - this.rider.vy, {maximum: 15, minimum: 0})) {
			this.rider.vy = this.free
		}
		this.isSliding = true
		this.still = 0
	}

	override lift(at: number) {
		super.lift(at)
		this.isDown = false
	}

	override rest(away: number) {
		super.rest(away)
		this.isDown = false
	}

	override step(dt: number) {
		if (this.isThumb && this.isDown) {
			this.still += dt
			// Downhill, or falling fast already, you meant the weight: then it steers with it.
			this.rider.hold = !this.isSliding || this.still > 0.25 || this.rider.vy < (this.rider.air ? -30 : 0)
			this.free = this.rider.air ? this.free - this.rider.feel.gravity * dt : this.rider.vy
		}
		super.step(dt)
	}
}

export const brush: Steering = {
	drive: (rider, land) => new Brush(rider, land),
	id: VariantId.make('brush'),
	name: 'Drag, dive when still'
}
