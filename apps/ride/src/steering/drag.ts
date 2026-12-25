// The rider goes where the thumb drags it, and stays there. A flick as the thumb leaves carries on through the air. Who does not steer for a while is brought back in front of the hearts, softly.
import {Number} from 'effect'

import {Drive} from './drive.ts'
import type {Steering} from './drive.ts'

import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How far from the last place a land has beside the way a thumb can still send you, in metres: here the banks begin.
const BANK = 9
// Metres for each pixel of the thumb.
const LANE = 0.15
// From one side to the other and a little more, in metres: as far as there ever is to go.
const FARTHEST = 45
// Seconds without steering after which the ride brings you back, and how far ahead of you it reaches for that, in metres.
const FREE = 6
const SOFT = 0.4
// Pixels a thumb rolls without meaning it.
export const ROLL = 14

export class Drag extends Drive {
	// Pixels a second, the shaking taken out.
	protected speed = 0
	private slid = 0
	private at = 0
	// What the last flick added to it.
	private flick = 0
	// Seconds since the thumb last steered. Somebody who never has is brought back from the start.
	private idle = FREE
	// Metres for each pixel to the left and to the right. With little glass left on a side it counts more there, so either hand reaches the whole valley from anywhere.
	private left = LANE
	private right = LANE

	private edge() {
		return this.land.wide(this.rider.s) - BANK
	}

	// Metres still to go: right of here, or left. The rider has it, so every machine brings a friend to the same place, and what sets the rider down somewhere else changes nothing about it.
	private go() {
		return this.isThumb ? this.rider.aim * FARTHEST : 0
	}

	private head(go: number) {
		this.rider.aim = clamp(go / FARTHEST, -1, 1)
	}

	override press(left: number, right: number) {
		const go = this.go()
		super.press(left, right)
		// The thumb is back: it catches what is left of its flick, not where it dragged you.
		this.head(go * this.flick > 0 ? go - Math.sign(go) * Number.min(Math.abs(go), Math.abs(this.flick)) : go)
		this.flick = 0
		this.speed = 0
		this.slid = 0
		const place = this.rider.x + this.go()
		const edge = this.edge()
		this.left = clamp((edge + place) / Number.max(12, left - 10), LANE, 0.6)
		this.right = clamp((edge - place) / Number.max(12, right - 10), LANE, 0.6)
	}

	// How far a slide takes you. What may only be a roll counts the same everywhere.
	private reach(slid: number) {
		const roll = clamp(slid, -ROLL, ROLL)
		return roll * LANE + (slid - roll) * (slid > 0 ? this.right : this.left)
	}

	override slide(right: number, _down: number, at: number) {
		const seconds = Number.max(1 / 240, at - this.at)
		this.head(this.go() + this.reach(right) - this.reach(this.slid))
		this.speed += ((right - this.slid) / seconds - this.speed) * clamp(seconds * 22, 0, 1)
		this.slid = right
		this.at = at
		if (Math.abs(right) > ROLL) this.idle = 0
	}

	override lift(at: number) {
		super.lift(at)
		this.flick = at - this.at < 0.06 && Math.abs(this.slid) > ROLL ? clamp(this.speed * 0.11 * LANE, -11, 11) : 0
		this.head(this.go() + this.flick)
		this.speed = 0
	}

	override rest(away: number) {
		const go = this.go()
		super.rest(0)
		this.head(this.idle < FREE || Math.abs(go) > SOFT ? go : clamp(away, -SOFT, SOFT))
	}

	override step(dt: number) {
		this.idle += dt
		super.step(dt)
	}

	protected override lean(dt: number) {
		// What pulls at you takes your place along with it.
		const edge = this.edge() + 2
		const place = clamp(this.rider.x + this.go() + this.rider.pushed * 0.4, -edge, edge)
		this.across(clamp((place - this.rider.x) * 9, -44, 44), 16, dt)
		this.head(place - this.rider.x - this.rider.vx * dt)
	}
}

export const drag: Steering = {drive: (rider, land) => new Drag(rider, land), id: VariantId.make('drag'), name: 'Drag'}
