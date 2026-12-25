// One rider as numbers: metres and seconds, along the way, across it and up. The same rules move you, your friends, the computer's riders and the tests.
import {Function, Number, Option, Schema} from 'effect'

import type {Wind} from '#land/land.ts'
import {clamp} from '#rig/space.ts'
import type {Mark, Place} from '#room/contract.ts'

// Above this the cape burns and the heart breaks.
export const FAST = 50
export const SLOWEST = 26
export const TOP = 88
// So many seconds a throw rises, also under a thumb that is still down.
export const RISES = 0.4

// After a broken heart time runs slowly, and quicker and quicker until it is as fast as ever.
export function quicker(slow: number, dt: number) {
	return slow + (1 - slow) * (1 - Math.exp(-dt * (slow < 0.5 ? 9 : 5)))
}

// Along the way, across it and up.
export type Spot = {readonly s: number; readonly x: number; readonly y: number}
// What the land did with a rider in this step.
export type Feat = typeof Feat.Type
export const Feat = Schema.Literals(['cap', 'dive', 'leap', 'seam', 'skip', 'wind'])

// The menu's sliders.
export type Sliders = {readonly dive: number; readonly gravity: number; readonly lift: number}

// What pulls at a rider in this step: the menu's sliders, bent by gifts. Fast is how fast breaks a heart, spring how much higher a throw goes.
export type Feel = {dive: number; fast: number; gravity: number; lift: number; spring: number}

// What a gift changes about the one who carries it, before each of their steps.
export type Knack = (rider: Rider, dt: number) => void

export class Rider {
	// Along the way, across it (-26 to 26) and up.
	s: number
	x: number
	y: number
	vs = 30
	vx = 0
	vy = 0
	// The speed along the ground, which only counts while the board touches it.
	along = 30
	air = false
	// Off the ground because it is under water, or in a road of wind, so far beside its middle. On the bright band.
	wet = false
	wind = Option.none<Wind>()
	beside = 0
	isLit = false
	// The thumb: down or up, and where to at the side, -1 to 1, as its way to steer means it.
	hold = false
	// Whether the thumb was up since a giant threw this rider.
	eased = true
	// For how many seconds the thumb is down, 0 without one.
	held = 0
	aim = 0
	// How hard gifts and giants pushed it across since its last step, for a thumb that has to give way to them.
	pushed = 0
	// Fast enough for a heart. Once fast in a flight, the hit counts until the landing.
	sure = false
	// How hot the cape shows it, 0 to 1.
	heat = 0
	squash = 0
	// How hard this step's landing was, 0 without one, and whether it was on a falling slope.
	landed = 0
	clean = false
	did = Option.none<Feat>()
	// Seconds since the last landing, soft cap, throw and bump. A throw that rises longer starts below zero.
	sinceLand = 9
	thrown = 9
	hurt = 9
	// On whose hands this rider stands.
	on = Option.none<Place>()
	readonly feel: Feel = {dive: 4, fast: FAST, gravity: 32, lift: 1, spring: 1}
	// What its own gift changes about it.
	knack: Knack = Function.constVoid
	// What gifts do in this step: the cape is spread, and it is thrown up, so fast up and along.
	open = false
	readonly tossed = {along: 0, up: 0}
	sliders: Sliders = {dive: 4, gravity: 32, lift: 1}

	constructor(s: number, x: number, y: number) {
		this.s = s
		this.x = x
		this.y = y
	}

	speed() {
		return Math.hypot(this.vs, this.vy)
	}

	away(other: Rider) {
		return Math.hypot(this.s - other.s, this.x - other.x, this.y - other.y)
	}

	copy(other: Rider) {
		this.s = other.s
		this.x = other.x
		this.y = other.y
		this.vs = other.vs
		this.vx = other.vx
		this.vy = other.vy
		this.along = other.along
		this.air = other.air
		this.wet = other.wet
		this.wind = other.wind
		this.beside = other.beside
		this.isLit = other.isLit
		this.hold = other.hold
		this.eased = other.eased
		this.held = other.held
		this.aim = other.aim
		this.sure = other.sure
		this.heat = other.heat
		this.squash = other.squash
		this.sinceLand = other.sinceLand
		this.thrown = other.thrown
		this.hurt = other.hurt
		this.on = other.on
		this.sliders = other.sliders
	}

	spot() {
		return {s: this.s, x: this.x, y: this.y} satisfies Spot
	}

	put(at: Spot) {
		this.s = at.s
		this.x = at.x
		this.y = at.y
	}

	// Where another machine says it is and how it moves.
	take(mark: Mark) {
		this.put(mark)
		this.vs = mark.vs
		this.vx = mark.vx
		this.vy = mark.vy
		this.along = mark.speed
		this.air = mark.air
		this.hold = mark.hold
		this.aim = mark.aim
		this.sure = mark.sure
		this.thrown = mark.thrown
		this.hurt = mark.hurt
		this.on = mark.on
	}

	// Onto somebody's hands, or off them. Where the thumb slid up there led nowhere, and leads nowhere now.
	stand(on: Option.Option<Place>) {
		this.on = on
		this.aim = 0
	}

	// Moves as this one does, a little beside or above it.
	board(other: Rider, at: Spot) {
		this.put(at)
		this.vs = other.vs
		this.vx = other.vx
		this.vy = other.vy
		this.along = other.along
		this.leave()
		this.sure = other.sure
	}

	// Into the air, also out of water or a road of wind.
	private leave() {
		this.air = true
		this.wet = false
		this.wind = Option.none()
	}

	// A step begins: what the sliders say, bent by its own gift.
	begin(dt: number, sliders = this.sliders) {
		this.sliders = sliders
		this.feel.dive = sliders.dive
		this.feel.fast = FAST
		this.feel.gravity = sliders.gravity
		this.feel.lift = sliders.lift
		this.feel.spring = 1
		this.open = false
		this.tossed.along = 0
		this.tossed.up = 0
		if (!this.hold) this.eased = true
		this.held = this.hold ? this.held + dt : 0
		this.knack(this, dt)
	}

	// For a gift: the cape is wings in this step.
	spread() {
		this.open = true
	}

	// For a gift: how much stronger each pull is during this step.
	bend(by: Readonly<Partial<Feel>>) {
		this.feel.dive *= by.dive ?? 1
		this.feel.fast *= by.fast ?? 1
		this.feel.gravity *= by.gravity ?? 1
		this.feel.lift *= by.lift ?? 1
		this.feel.spring *= by.spring ?? 1
	}

	// On its way up from a real jump, not a bump.
	leaps() {
		return this.air && this.vy > 9
	}

	// How far away along and across the ground.
	apart(other: Rider) {
		return Math.hypot(this.s - other.s, this.x - other.x)
	}

	// For a gift: throws it up, so fast up and at least so fast along. Only with the thumb up, and not again and again.
	toss(up: number, along: number) {
		if (this.hold || this.thrown < 2) return
		this.tossed.up = Number.max(this.tossed.up, up)
		this.tossed.along = Number.max(this.tossed.along, along)
	}

	// For a gift or a rule between riders: metres a second more along, across and up. On the ground only a push up lifts off.
	nudge(along: number, across: number, up: number) {
		this.vs += along
		this.vx += across
		this.pushed += across
		this.vy += up
		if (!this.air) this.along += along
		if (up > 0) this.air = true
	}

	// Drops in at a place, a little above the ground.
	start(s: number, x: number, ground: number) {
		this.s = s
		this.x = x
		this.y = ground + 9
		this.vs = 34
		this.vx = 0
		this.vy = 0
		this.along = 30
		this.leave()
		this.sure = false
		this.squash = 0
		this.sinceLand = 9
		this.thrown = 9
		this.hurt = 9
	}

	// Through the heart: faster, and up again, the higher the bigger the giant was. From the top one sees what comes next.
	through(grown = 1) {
		const speed = this.speed()
		this.vs = Number.max(this.vs, speed * 0.93) + 4
		this.vy = Number.max(this.vy, 0) + clamp(10 + (speed - 50) * 0.5, 10, 28) * Number.max(1, grown) ** 0.4
		this.thrown = 9
	}

	// Off the giant, too slow.
	bounce() {
		this.vs = -20
		this.vy = 15
		this.hurt = 0
		this.air = true
		this.sure = false
	}

	// Missed the heart: the giant flicks you to where it was, and on.
	flick(across: number, up: number) {
		this.leave()
		this.vs = Number.max(this.vs, 40) + 6
		this.vx += across
		this.vy = up
		this.hurt = 0.1
		this.squash = 0.6
	}

	// Through something hard that gives way: on, a little slower.
	batter() {
		const speed = Number.max(this.speed() * 0.9, 40)
		this.hurt = 0.05
		this.vs = speed
		if (this.air) this.vy = Number.max(this.vy, 6)
		else this.along = speed
	}

	// Off something soft, too slow to break it: on, but slower.
	bump(kept: number) {
		this.along *= kept
		this.vs *= kept
		this.hurt = 0
	}

	// Through something low: on along the grass, faster.
	spur(least: number, more: number) {
		this.along = Number.max(this.along, this.speed()) + more
		this.vs = Number.max(this.vs, least) + more
	}

	// A giant throws you: so fast along the way and up.
	hurl(along: number, up: number) {
		this.leave()
		this.vs = along
		this.vy = up
		this.thrown = 0
		this.squash = 1
		this.eased = false
	}

	// The same, off something soft: the thumb counts at once.
	boing(along: number, up: number) {
		this.hurl(along, up)
		this.thrown = RISES
	}

	light() {
		this.sure = true
	}

	// So much faster, whichever way it goes.
	hasten(more: number) {
		this.along += more
		this.vs += more
		this.sure ||= this.speed() > FAST - 4
	}

	// Where a giant comes down again, the ground throws you on.
	stomp() {
		this.air = true
		this.vy = Number.max(this.vy, 17)
		this.vs = Number.max(this.vs, 36) + 4
		this.hurt = 0.2
		this.squash = 0.6
	}

	// From a friend you always fly fast enough.
	hurry() {
		this.sure = true
		this.vs = Number.max(this.vs, 45) + 7
	}

	// Up into the air.
	launch(up: number) {
		this.leave()
		this.vy = up
		this.thrown = 0
		this.squash = 0.8
	}

	// Off into the air whatever the thumb does for the first `rise` seconds. Forward you always fly fast enough.
	fling(way: {readonly rise: number; readonly vs: number; readonly vx: number; readonly vy: number}) {
		this.leave()
		this.sure = way.vs > 0
		this.vs = way.vs
		this.vx = way.vx
		this.vy = way.vy
		this.thrown = RISES - way.rise
		this.squash = 0.8
	}

	// Along a way through the air at such a pace, whatever the thumb does. The way says how far off it is.
	glide(
		way: {readonly above: number; readonly across: number; readonly ahead: number; readonly pace: number},
		dt: number
	) {
		const share = clamp(dt * 7, 0, 1)
		this.fling({
			rise: 0.1,
			vs: this.vs + (way.pace + clamp(way.ahead * 2, -30, 150) - this.vs) * share,
			vx: 0,
			vy: this.vy + (clamp(way.above * 3, -30, 45) - this.vy) * share + this.feel.gravity * dt
		})
		this.x += way.across * clamp(dt * 3, 0, 1)
	}

	// Under a friend who jumped off.
	tread() {
		this.squash = 1
		this.along += 9
		this.vs += 9
	}
}
