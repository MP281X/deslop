// What stands in the way: a giant with a heart. Fast enough you go through it, too slow you bounce off, and who rides below makes it hop.
import {Array, Number} from 'effect'

import {TALL_SIZE} from './tall.ts'

import type {Rider} from '#game/rider.ts'
import type {Variant} from '#game/variant.ts'
import type {Stand} from '#land/ground.ts'
import {clamp, smooth} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'

// Metres from the feet of one that is life-size to its heart.
const CHEST = 25
// Seconds after a friend's throw in which a rider still gets up to a heart too high for one.
const THROWN = 3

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
	readonly body: Body
	readonly n: number
	// Along the way, across it, and the ground it stands on. One larger than life stands deep in it, so its heart hangs where everybody gets to, unless it is too tall for one.
	s: number
	x: number
	y: number
	readonly foot: number
	// How many times life-size it is.
	readonly size: number
	readonly isTall: boolean
	// How far the heart hangs in front of its middle and above the ground, and how close you have to come.
	front: number
	heart: number
	reach: number
	// 0 on the ground, 1 at the top of its hop.
	up = 0
	// When somebody last bounced off.
	hit = -9
	// Until when it stands still, because a friend throws somebody at it.
	still = -9
	// One frame a bone, twelve times a second.
	frames: readonly Frame[]

	private tick = -1

	constructor(n: number, stand: Stand, body: Body) {
		this.n = n
		this.s = stand.s
		this.x = stand.x
		this.y = stand.y
		this.isTall = stand.isTall
		this.size = stand.isTall ? Number.max(TALL_SIZE, stand.size) : stand.size
		this.front = 9 * this.size
		this.heart = CHEST * (stand.isTall ? this.size : 1)
		this.reach = 5.2 * this.size ** 0.85
		this.foot = stand.y + this.heart - CHEST * this.size
		this.body = body
		this.frames = body.rest
	}

	// A friend throws somebody at it: it stands still until that moment of the game.
	wait(until: number) {
		this.still = until
	}

	// The game's clock jumps by so many seconds.
	retime(seconds: number) {
		this.hit += seconds
		this.still += seconds
	}

	// The body at this twelfth of a second. `near` is 0 far away and 1 when you are there.
	protected abstract pose(tick: number, near: number, rider: Rider, now: number): readonly Frame[]

	show(tick: number, rider: Rider, now: number) {
		if (this.tick === tick) return
		this.tick = tick
		this.frames = this.pose(tick, clamp(1 - (this.s - rider.s - 30 * this.size) / (130 * this.size), 0, 1), rider, now)
	}

	// How far its feet are off the ground.
	rise() {
		return smooth(0, 1, this.up) * 34 * this.size - 0.5
	}

	private above(rider: Rider) {
		return Number.decrement(this.y + this.heart - rider.y)
	}

	// How wide the dark patch under it is.
	shadow() {
		return (19 - 7 * this.up) * this.size
	}

	away(rider: Rider) {
		return Math.hypot(this.s - this.front - rider.s, this.above(rider))
	}

	// Thumb up and the heart lit: it draws you in, also when you come a little short. Holding still dives under it.
	draw(rider: Rider, dt: number) {
		if (this.isTall && rider.thrown > THROWN) return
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
	meet(rider: Rider, dt: number) {
		const ahead = this.s - this.front - rider.s
		const across = this.x - rider.x
		if (!Number.between(ahead, {maximum: 58, minimum: -this.reach}) || !rider.air || this.up > 0.2) return 'misses'
		if (Math.hypot(ahead, this.above(rider), across) < this.reach + 1.2) {
			if (rider.sure) return 'breaks'
			return rider.hurt > 1 ? 'bounces' : 'misses'
		}
		this.draw(rider, dt)
		const high = (rider.y - this.y - this.heart) / this.size
		// Chest and shoulders are solid, below them the cloak is open.
		return ahead < 1 &&
			Number.between(high, {maximum: 13, minimum: -11}) &&
			Math.abs(across) < 15 * this.size &&
			rider.hurt > 1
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

	private stays(rider: Rider) {
		return this.up > 0 && Math.abs(this.s - rider.s) < 40 && !(rider.sure && rider.air)
	}

	// Whoever flies towards the heart keeps it down, also while a friend rides on underneath.
	private waits(rider: Rider) {
		return rider.sure && rider.air && Number.between(this.s - rider.s, {maximum: 95, minimum: 0}) && !this.hops(rider)
	}

	// Its own movement, every frame, for all people alike; `now` is the game's clock, the same on every phone. It may walk: `s` and `x` are where it is.
	move(dt: number, people: readonly Rider[], now: number) {
		const isUp =
			now > this.still &&
			Array.some(people, rider => this.hops(rider) || this.stays(rider)) &&
			!Array.some(people, rider => this.waits(rider))
		this.up = clamp(this.up + (isUp ? dt / 0.32 : -dt / 0.3), 0, 1)
	}

	// The heart is yours: the computer's riders dive under it.
	duck(rider: Rider, dt: number) {
		if (rider.air && this.s - rider.s < 60 && rider.y > this.y + 11) rider.nudge(0, 0, -60 * dt)
	}
}
