// Drag, and a thumb that moves only steers: one that rests is heavy, and dives.
import {Drag, ROLL} from './drag.ts'
import type {Steering} from './drive.ts'

import {VariantId} from '#room/contract.ts'

class Brush extends Drag {
	private isDown = false
	// It moved on purpose since it came down, and the seconds since it last did.
	private isSliding = false
	private still = 0
	// What diving added to this fall since the thumb came down, in metres a second.
	private dived = 0

	override press(left: number, right: number) {
		super.press(left, right)
		this.isDown = true
		this.isSliding = false
		this.dived = 0
	}

	override slide(right: number, down: number, at: number) {
		super.slide(right, down, at)
		if (Math.abs(this.speed) < 130 || Math.abs(right) < ROLL) return
		// It came down to steer: the dive of its first moment never was.
		if (!this.isSliding && this.rider.air && this.dived < 15) this.rider.vy += this.dived
		this.isSliding = true
		this.still = 0
	}

	override lift(at: number) {
		super.lift(at)
		this.isDown = false
	}

	override rest() {
		super.rest()
		this.isDown = false
	}

	override step(dt: number) {
		if (this.isThumb && this.isDown) {
			this.still += dt
			// Downhill, or falling fast already, you meant the weight: then it steers with it.
			this.rider.hold = !this.isSliding || this.still > 0.25 || this.rider.vy < (this.rider.air ? -30 : 0)
			if (!this.rider.air) {
				this.dived = 0
			} else if (this.rider.hold && this.rider.thrown > 0.4) {
				this.dived += (this.rider.feel.dive * this.rider.feel.gravity - this.rider.feel.gravity) * dt
			}
		}
		super.step(dt)
	}
}

export const brush: Steering = {
	drive: (rider, land) => new Brush(rider, land),
	id: VariantId.make('brush'),
	name: 'Drag, dive when still'
}
