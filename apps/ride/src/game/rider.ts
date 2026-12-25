// One rider as numbers: metres and seconds, along the way, across it and up. The same rules move you, your friends, the computer's riders and the tests.
import {Number} from 'effect'

import {clamp} from '#rig/space.ts'

// Above this the cape burns and the heart breaks.
export const FAST = 50
export const SLOWEST = 26
export const TOP = 88

// What pulls at a rider in this step: the menu's sliders, bent by gifts.
export type Feel = {dive: number; gravity: number; lift: number}

export class Rider {
	// Along the way, across it (-26 to 26) and up.
	public s: number
	public x: number
	public y: number
	public vs = 30
	public vx = 0
	public vy = 0
	// The speed along the ground, which only counts while the board touches it.
	public along = 30
	public air = false
	// The thumb: down or up, and how far to a side, -1 to 1.
	public hold = false
	public aim = 0
	// Fast enough for a heart. Once fast in a flight, the hit counts until the landing.
	public sure = false
	// How hot the cape shows it, 0 to 1.
	public heat = 0
	public squash = 0
	// How hard this step's landing was, 0 without one, and whether it was on a falling slope.
	public landed = 0
	public clean = false
	// Seconds since the last landing, throw and bump.
	public sinceLand = 9
	public thrown = 9
	public hurt = 9
	public readonly feel: Feel = {dive: 4, gravity: 32, lift: 1}

	public constructor(s: number, x: number, y: number) {
		this.s = s
		this.x = x
		this.y = y
	}

	public speed() {
		return Math.hypot(this.vs, this.vy)
	}

	public copy(other: Rider) {
		this.s = other.s
		this.x = other.x
		this.y = other.y
		this.vs = other.vs
		this.vx = other.vx
		this.vy = other.vy
		this.along = other.along
		this.air = other.air
		this.hold = other.hold
		this.aim = other.aim
		this.sure = other.sure
		this.heat = other.heat
		this.squash = other.squash
		this.sinceLand = other.sinceLand
		this.thrown = other.thrown
		this.hurt = other.hurt
		this.setFeel(other.feel)
	}

	public setFeel(feel: Readonly<Feel>) {
		this.feel.dive = feel.dive
		this.feel.gravity = feel.gravity
		this.feel.lift = feel.lift
	}

	// For a gift: how much stronger each pull is during this step.
	public bend(by: Readonly<Partial<Feel>>) {
		this.feel.dive *= by.dive ?? 1
		this.feel.gravity *= by.gravity ?? 1
		this.feel.lift *= by.lift ?? 1
	}

	// For a gift or a rule between riders: metres a second more along, across and up. On the ground only a push up lifts off.
	public nudge(along: number, across: number, up: number) {
		this.vs += along
		this.vx += across
		this.vy += up
		if (!this.air) this.along += along
		if (up > 0) this.air = true
	}

	// Drops in at a place, a little above the ground.
	public start(s: number, x: number, ground: number) {
		this.s = s
		this.x = x
		this.y = ground + 9
		this.vs = 34
		this.vx = 0
		this.vy = 0
		this.along = 30
		this.air = true
		this.sure = false
		this.squash = 0
		this.sinceLand = 9
		this.thrown = 9
		this.hurt = 9
	}

	// Through the heart: faster, and up again.
	public through() {
		const speed = this.speed()
		this.vs = Number.max(this.vs, speed * 0.93) + 4
		this.vy = Number.max(this.vy, 0) + clamp(10 + (speed - 50) * 0.5, 10, 28)
		this.thrown = 9
	}

	// Off the giant, too slow.
	public bounce() {
		this.vs = -20
		this.vy = 15
		this.hurt = 0
		this.air = true
		this.sure = false
	}

	// Where a giant comes down again, the ground throws you on.
	public stomp() {
		this.air = true
		this.vy = Number.max(this.vy, 17)
		this.vs = Number.max(this.vs, 36) + 4
		this.hurt = 0.2
		this.squash = 0.6
	}

	// Up from a friend's shoulders. From a friend you always fly fast enough.
	public launch(up: number) {
		this.air = true
		this.sure = true
		this.vy = up
		this.thrown = 0
		this.squash = 0.8
	}

	// Under a friend who jumped off.
	public tread() {
		this.squash = 1
		this.along += 9
		this.vs += 9
	}
}
