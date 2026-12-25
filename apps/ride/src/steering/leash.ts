// A lean whose middle follows the thumb, so turning back works at once wherever it has got to. In the air you keep the way you had.
import {Drive} from './drive.ts'
import type {Steering} from './drive.ts'

import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Pixels of the thumb from straight on to all the way over.
const LEASH = 38

class Leash extends Drive {
	private middle = 0

	override press(left: number, right: number) {
		super.press(left, right)
		this.middle = 0
	}

	override slide(right: number) {
		this.middle = clamp(this.middle, right - LEASH, right + LEASH)
		const over = (right - this.middle) / LEASH
		// Small slides stay small.
		this.rider.aim = Math.sign(over) * Math.abs(over) ** 1.25
	}

	override rest() {
		super.rest(0)
		this.rider.aim = 0
	}

	protected override lean(dt: number) {
		const free = this.rider.air ? 4 : 6
		this.across(this.rider.aim * 32, this.rider.hold ? 12 : free, dt)
		if (Math.abs(this.rider.x) > 16) this.bank(dt)
	}
}

export const leash: Steering = {
	drive: (rider, land) => new Leash(rider, land),
	id: VariantId.make('leash'),
	name: 'Lean, carries on'
}
