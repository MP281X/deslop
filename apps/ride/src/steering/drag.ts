// The rider goes where the thumb drags it, and stays there. A flick as the thumb leaves carries on through the air.
import {Number} from 'effect'

import {Drive} from './drive.ts'
import type {Steering} from './drive.ts'

import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How far to a side the thumb can send you, in metres: here the banks begin.
const EDGE = 17
// Metres for each pixel of the thumb.
const LANE = 0.15
// Pixels a thumb rolls without meaning it.
export const ROLL = 14

export class Drag extends Drive {
	// Metres still to go: right of here, or left. What sets the rider down somewhere else changes nothing about it.
	protected go = 0
	// Pixels a second, the shaking taken out.
	protected speed = 0
	private slid = 0
	private at = 0
	// What the last flick added to it.
	private flick = 0
	// Metres for each pixel to the left and to the right. With little glass left on a side it counts more there, so either hand reaches the whole valley from anywhere.
	private left = LANE
	private right = LANE

	override press(left: number, right: number) {
		super.press(left, right)
		// The thumb is back: it catches what is left of its flick, not where it dragged you.
		if (this.go * this.flick > 0) this.go -= Math.sign(this.go) * Number.min(Math.abs(this.go), Math.abs(this.flick))
		this.flick = 0
		this.speed = 0
		this.slid = 0
		const place = this.rider.x + this.go
		this.left = clamp((EDGE + place) / Number.max(12, left - 10), LANE, 0.6)
		this.right = clamp((EDGE - place) / Number.max(12, right - 10), LANE, 0.6)
	}

	// How far a slide takes you. What may only be a roll counts the same everywhere.
	private reach(slid: number) {
		const roll = clamp(slid, -ROLL, ROLL)
		return roll * LANE + (slid - roll) * (slid > 0 ? this.right : this.left)
	}

	override slide(right: number, _down: number, at: number) {
		const seconds = Number.max(1 / 240, at - this.at)
		this.go += this.reach(right) - this.reach(this.slid)
		this.speed += ((right - this.slid) / seconds - this.speed) * clamp(seconds * 22, 0, 1)
		this.slid = right
		this.at = at
	}

	override lift(at: number) {
		super.lift(at)
		if (at - this.at < 0.06 && Math.abs(this.slid) > ROLL) this.flick = clamp(this.speed * 0.11 * LANE, -11, 11)
		this.go += this.flick
		this.speed = 0
	}

	override rest() {
		this.isThumb = true
	}

	override steer(wish: Parameters<Drive['steer']>[0]) {
		super.steer(wish)
		this.go = 0
	}

	protected override lean(dt: number) {
		// What pulls at you takes your place along with it.
		this.go = clamp(this.rider.x + this.go + this.rider.pushed * 0.4, -EDGE - 2, EDGE + 2) - this.rider.x
		this.across(clamp(this.go * 9, -44, 44), 16, dt)
		this.go -= this.rider.vx * dt
	}
}

export const drag: Steering = {drive: (rider, land) => new Drag(rider, land), id: VariantId.make('drag'), name: 'Drag'}
