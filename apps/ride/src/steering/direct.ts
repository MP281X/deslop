// The rider goes where the thumb goes, at once: a shorter slide, three times the answer, and no valley pulling you back while you steer.
import {Drive} from './drive.ts'
import type {Steering} from './drive.ts'

import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

class Direct extends Drive {
	public override slide(right: number) {
		this.rider.aim = clamp(right / 40, -1, 1)
	}

	protected override lean(dt: number) {
		if (!this.rider.hold || this.rider.aim === 0) {
			super.lean(dt)
			return
		}
		this.rider.vx += (clamp(this.rider.aim, -1, 1) * 30 - this.rider.vx) * clamp(dt * 22, 0, 1)
		this.rider.x = clamp(this.rider.x + this.rider.vx * dt, -26, 26)
	}
}

export const direct: Steering = {
	drive: (rider, land) => new Direct(rider, land),
	id: VariantId.make('direct'),
	name: 'Direct'
}
