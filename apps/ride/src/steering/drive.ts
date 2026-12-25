// How a rider moves, and the first one thumb: hold pulls you down, letting go lets you fly, sliding the held thumb leans you to a side.
import {Number} from 'effect'

import {RISES, SLOWEST, TOP} from '#game/rider.ts'
import type {Rider} from '#game/rider.ts'
import type {Variant} from '#game/variant.ts'
import type {Ground} from '#land/ground.ts'
import {clamp} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// A way to steer makes one drive for every rider, and one more to try things out in the computer's head.
export type Steering = Variant & {readonly drive: (rider: Rider, land: Ground) => Drive}

// Another way to steer extends this and overrides only what it does differently.
export class Drive {
	protected readonly rider: Rider
	protected readonly land: Ground
	// Whether a thumb steers it, here or on a friend's phone. The computer's riders lean the way below whatever the thumbs do.
	isThumb = false
	// Whether a thumb can steer without diving.
	readonly isFree: boolean = false

	constructor(rider: Rider, land: Ground) {
		this.rider = rider
		this.land = land
	}

	// The thumb comes down, with so many pixels of glass to its left and right.
	press(_left: number, _right: number) {
		this.isThumb = true
		this.rider.hold = true
		this.rider.aim = 0
	}

	// It is so many pixels right and down of where it came down, at this second of any clock.
	slide(right: number, _down: number, _at: number) {
		this.rider.aim = clamp(right / 64, -1, 1)
	}

	lift(_at: number) {
		this.rider.hold = false
	}

	// Every frame without a thumb: the ride brings you back in front of the next heart by itself, `away` metres to the side.
	rest(away: number) {
		this.isThumb = true
		this.rider.aim = clamp(away / 16, -0.6, 0.6)
	}

	// The computer rides: whether it would hold the thumb down, and how far to a side it would lean, -1 to 1.
	steer(wish: {readonly aim: number; readonly hold: boolean}) {
		this.isThumb = false
		this.rider.aim = wish.aim
		this.rider.hold = wish.hold
	}

	// One step of a hundred-and-twentieth of a second or so.
	step(dt: number) {
		// A throw gets to rise first, also under a thumb that is still down.
		const weight = this.rider.feel.gravity * (this.rider.hold && this.rider.thrown > RISES ? this.rider.feel.dive : 1)
		this.rider.sinceLand += dt
		this.rider.thrown += dt
		this.rider.hurt += dt
		this.rider.squash *= Math.exp(-dt * 8)
		this.rider.landed = 0
		if (this.isThumb) this.lean(dt)
		else this.follow(dt)
		this.rider.pushed = 0
		this.rider.x = clamp(this.rider.x + this.rider.vx * dt, -26, 26)
		if (this.rider.air) this.fly(dt, weight)
		else this.roll(dt, weight)
		this.rider.sure = this.rider.speed() > this.rider.feel.fast || (this.rider.air && this.rider.sure)
	}

	// Sideways, under a thumb.
	protected lean(dt: number) {
		this.follow(dt)
	}

	// The thumb leans you, the valley brings you back.
	private follow(dt: number) {
		this.across(clamp(this.rider.aim, -1, 1) * 24, 7, dt)
		this.bank(dt)
	}

	// Towards so many metres a second sideways, and how quickly you get there.
	protected across(speed: number, grip: number, dt: number) {
		this.rider.vx += (speed - this.rider.vx) * clamp(dt * grip, 0, 1)
	}

	// The hillsides turn you round.
	protected bank(dt: number) {
		if (!this.rider.air) this.rider.vx -= this.land.lean(this.rider.x, this.rider.s) * 26 * dt
	}

	protected fly(dt: number, weight: number) {
		this.rider.vy -= weight * dt
		this.rider.s += this.rider.vs * dt
		this.rider.y += this.rider.vy * dt
		const ground = this.land.height(this.rider.x, this.rider.s)
		if (this.rider.y > ground) return
		this.rider.y = ground
		this.touchDown()
	}

	// Down on a falling slope keeps the speed and adds some; anywhere else costs a fifth.
	private touchDown() {
		const slope = this.land.slope(this.rider.x, this.rider.s)
		const long = Math.hypot(1, slope)
		const along = (this.rider.vs + this.rider.vy * slope) / long
		const hard = Math.abs(this.rider.vy - this.rider.vs * slope) / long
		const falling = slope < -0.12
		const kept = Number.max(falling ? along : along * 0.8, SLOWEST)
		this.rider.clean = falling && hard < 24
		this.rider.along = Number.max(kept, this.rider.speed() * 0.45)
		if (this.rider.clean && this.rider.along > 30) this.rider.along += 5
		this.rider.air = false
		this.rider.sinceLand = 0
		this.rider.landed = Number.max(hard, 0.01)
		this.rider.squash = clamp(hard / 42, 0.15, 1)
		this.rider.vs = this.rider.along / long
		this.rider.vy = this.rider.vs * slope
	}

	protected roll(dt: number, weight: number) {
		const slope = this.land.slope(this.rider.x, this.rider.s)
		const long = Math.hypot(1, slope)
		const uphill = this.rider.hold ? weight * 1.15 : weight * 0.36
		this.rider.along -= (((slope < 0 ? weight * 0.55 : uphill) * slope) / long) * dt
		this.rider.along -= this.rider.along * (this.rider.hold && slope > 0 ? 0.45 : 0.11) * dt
		if (this.rider.along < 36) this.rider.along += 34 * dt
		this.rider.along = clamp(this.rider.along, SLOWEST, TOP)
		this.rider.vs = this.rider.along / long
		this.rider.vy = (this.rider.along * slope) / long
		this.rider.s += this.rider.vs * dt
		const free = this.rider.y + this.rider.vy * dt - 0.5 * weight * dt * dt
		const ground = this.land.height(this.rider.x, this.rider.s)
		this.rider.y = ground
		// The ground falls away from under the board.
		if ((free > ground + 0.0002 && !this.rider.hold && this.rider.along > 25) || free > ground + 0.12) {
			this.rider.air = true
			this.rider.y = Number.max(free, ground)
			this.rider.vy += Number.max(0, this.rider.vy) * 0.12 * this.rider.feel.lift
		}
	}
}

export const thumb: Steering = {
	drive: (rider, land) => new Drive(rider, land),
	id: VariantId.make('thumb'),
	name: 'Lean, back to the middle'
}
