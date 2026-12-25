// What stands in the way: a giant with a heart. Fast enough you go through it, too slow you bounce off, and who rides below makes it hop.
import {Number} from 'effect'

import type {Rider} from '#game/rider.ts'
import type {Variant} from '#game/variant.ts'
import type {Stand} from '#land/ground.ts'
import {clamp, smooth} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'

// How a giant looks, as plain names and numbers: what a look on the page draws. The figures file is written by src/sculpt.
export type Body = {
	// Sixteen colours of giant n, by the number the clay was given.
	readonly colours: (n: number) => Float32Array
	// Its file in src/figures, and the shapes in it: the whole giant, and the pieces it breaks into.
	readonly figure: string
	readonly pieces: string
	// How each bone lay in the clay, turned back.
	readonly rest: readonly Frame[]
	readonly shape: string
	readonly size: number
}

export type GiantKind = Variant & {readonly body: Body; readonly giant: (n: number, stand: Stand) => Giant}

// Another giant extends this and overrides what it does differently: how it moves, where its heart is, how it stands.
export abstract class Giant {
	public readonly body: Body
	public readonly n: number
	// Along the way, across it, and its feet.
	public s: number
	public x = 0
	public y: number
	// How far the heart hangs in front of its middle and above its feet, and how close you have to come.
	public front = 9
	public heart = 25
	public reach = 5.2
	// 0 on the ground, 1 at the top of its hop.
	public up = 0
	// When somebody last bounced off.
	public hit = -9
	// One frame a bone, twelve times a second.
	public frames: readonly Frame[]

	private tick = -1

	public constructor(n: number, stand: Stand, body: Body) {
		this.n = n
		this.s = stand.s
		this.y = stand.y
		this.body = body
		this.frames = body.rest
	}

	// The body at this twelfth of a second. `near` is 0 far away and 1 when you are there.
	protected abstract pose(tick: number, near: number, rider: Rider, now: number): readonly Frame[]

	public show(tick: number, rider: Rider, now: number) {
		if (this.tick === tick) return
		this.tick = tick
		this.frames = this.pose(tick, clamp(1 - (this.s - rider.s - 30) / 130, 0, 1), rider, now)
	}

	// How far its feet are off the ground.
	public rise() {
		return smooth(0, 1, this.up) * 34 - 0.5
	}

	private above(rider: Rider) {
		return Number.decrement(this.y + this.heart - rider.y)
	}

	// How wide the dark patch under it is.
	public shadow() {
		return 19 - 7 * this.up
	}

	public away(rider: Rider) {
		return Math.hypot(this.s - this.front - rider.s, this.above(rider))
	}

	// Thumb up and the heart lit: it draws you in, also when you come a little short. Holding still dives under it.
	public draw(rider: Rider, dt: number) {
		const ahead = this.s - this.front - rider.s
		const above = this.above(rider)
		if (!rider.sure || rider.hold || !rider.air || ahead < 0 || ahead > 58 || Math.abs(above) > 24) return
		const left = Number.max(0.1, ahead / Number.max(rider.vs, 20))
		rider.nudge(
			0,
			clamp(((this.x - rider.x) / left - rider.vx) * 4, -40, 40) * dt,
			clamp((above / left + 16 * left - rider.vy) * 7, -70, 95) * dt
		)
	}

	// One step of a rider near it.
	public meet(rider: Rider, dt: number) {
		const ahead = this.s - this.front - rider.s
		const across = this.x - rider.x
		if (!Number.between(ahead, {maximum: 58, minimum: -this.reach}) || !rider.air || this.up > 0.2) return 'misses'
		if (Math.hypot(ahead, this.above(rider), across) < this.reach + 1.2) {
			if (rider.sure) return 'breaks'
			return rider.hurt > 1 ? 'bounces' : 'misses'
		}
		this.draw(rider, dt)
		const high = rider.y - this.y
		// Chest and shoulders are solid, below them the cloak is open.
		return ahead < 1 && Number.between(high, {maximum: 38, minimum: 14}) && Math.abs(across) < 15 && rider.hurt > 1
			? 'bounces'
			: 'misses'
	}

	// Who does not hit the heart rides on underneath: the giant hops over them.
	protected hops(rider: Rider) {
		const ahead = this.s - rider.s
		if (ahead >= 52 || ahead <= -26) return false
		if (rider.hurt < 3 || !rider.air) return true
		if (rider.vy >= 0) return false
		const there = rider.y + (rider.vy * (ahead - this.front)) / Number.max(20, rider.vs)
		return rider.y < this.y + 11 || (rider.hold && ahead < 34 && there < this.y + 12)
	}

	// Its own movement, every frame; `now` is the game's clock. It may walk: `s` and `x` are where it is.
	public move(dt: number, rider: Rider, _now: number) {
		const stays = this.up > 0 && Math.abs(this.s - rider.s) < 40 && !(rider.sure && rider.air)
		const change = this.hops(rider) || stays ? dt / 0.32 : -dt / 0.3
		this.up = clamp(this.up + change, 0, 1)
	}

	// The heart is yours: the computer's riders dive under it.
	public duck(rider: Rider, dt: number) {
		if (rider.air && this.s - rider.s < 60 && rider.y > this.y + 11) rider.nudge(0, 0, -60 * dt)
	}
}
