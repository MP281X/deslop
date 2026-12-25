// What stands in the way: a giant with a heart. Fast enough you go through it, too slow you bounce off, and who rides below makes it hop.
import {Array, Function, MutableHashSet, Number, Option, Schema, pipe} from 'effect'

import {TALL_SIZE} from './tall.ts'

import type {Rider} from '#game/rider.ts'
import type {Variant} from '#game/variant.ts'
import type {Ground, Stand} from '#land/ground.ts'
import {clamp, smooth} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'

// Metres from the feet of one that is life-size to its heart.
const CHEST = 25
// Seconds after a friend's throw in which a rider still gets up to a heart too high for one.
const THROWN = 3
// After so many seconds a thumb that came down is just there.
const FRESH = 1.2

// How a giant looks, as plain names and numbers: what a look on the page draws. The figures file is written by src/sculpt.
export type Body = {
	// Sixteen colours of giant n, by the number the clay was given.
	readonly colours: (n: number) => Float32Array
	// Its file in src/figures, and the shapes in it: the whole giant, and the pieces it breaks into.
	readonly figure: string
	// How a piece of it flies off. `from` is where it was in the clay.
	readonly fling: (from: Vector, loose: Loose) => Fling
	// How much of the haze lies on it, 0 to 1: with less you know from far away which one comes.
	readonly haze: number
	readonly pieces: string
	// How each bone lay in the clay, turned back.
	readonly rest: readonly Frame[]
	readonly shape: string
	readonly size: number
	// The bones whose clay comes off in one piece. The first is its face: that flies past whoever broke it.
	readonly whole: readonly number[]
}

// A piece as it comes off: from which bone, with which part of the giant (0 all of it), a number of chance of its own, -0.5 to 0.5, and where in the clay whoever hit it came, across and up, how fast and on which side of the piece.
export type Loose = {
	readonly at: readonly [x: number, y: number]
	readonly bone: number
	readonly chance: (nth: number) => number
	readonly part: number
	readonly side: number
	// How many times bigger than its clay the giant was.
	readonly size: number
	readonly speed: number
	readonly vs: number
}
// Metres a second along the way, across it and up, how much the air stops it, how fast it falls and turns, and after how many seconds it goes.
export type Fling = {
	readonly by: Vector
	readonly drag: number
	readonly falls: number
	readonly spin: Vector
	readonly wait: number
}

export type GiantKind = Variant & {
	readonly body: Body
	readonly giant: (n: number, stand: Stand, land: Ground) => Giant
	// Whether its heart may hang too high for one rider.
	readonly isHigh: boolean
}

// What happens when a rider comes to a giant: nothing, through its heart, off it, past it without touching the heart, or a number: that part of it is knocked out.
export type Met = typeof Met.Type
export const Met = Schema.Union([Schema.Literals(['bounces', 'breaks', 'misses', 'passes']), Schema.Int])

// Where the thumb is down, from and to so many metres before it.
export type Tune = readonly (readonly [from: number, to: number])[]

// Who is around it: the people, and all four riders. `now` is the game's clock, the same on every phone.
export type Around = {readonly all: readonly Rider[]; now: number; people: readonly Rider[]}

export function isDown(tune: Tune, ahead: number) {
	return Array.some(tune, press => ahead < press[0] && ahead > press[1])
}

// Another giant extends this and overrides what it does differently: how it moves, where its heart is, how it stands.
export abstract class Giant {
	readonly body: Body
	readonly n: number
	// Along the way, across it, and the ground it stands on. One larger than life stands deep in it, so its heart hangs where everybody gets to, unless it is too tall for one.
	s: number
	x: number
	y: number
	foot: number
	// How many times bigger than its clay, and how much of that the land gave it: the higher one flies after it.
	readonly size: number
	readonly grown: number
	readonly isTall: boolean
	// How far the heart hangs in front of its middle, to the side and above the ground, and how close you have to come.
	front: number
	aside = 0
	heart: number
	reach: number
	// 0 on the ground, 1 at the top of its hop.
	up = 0
	// When somebody last bounced off.
	hit = -9
	// Which parts of it are gone, and which bone each part is.
	readonly lost = MutableHashSet.empty<number>()
	readonly bones: readonly number[] = []
	// Whether it wants more than speed, so that the computer has to try it out before it rides for the heart.
	readonly isTrial: boolean = false
	// Whether you choose the side you come from: in front of it the ride takes nobody to the middle.
	readonly isWide: boolean = false
	// Whether a part of it is so hard that one feels it.
	readonly isHard: boolean = false
	// So many metres before it one has to stay low, and no friend throws you up.
	readonly low: number = 0
	// So many metres further ahead the computer's riders come to it, to do their part before you are there.
	readonly early: number = 0
	// If the giant itself says when the thumb is down.
	readonly tune: Tune = []
	protected readonly dark: number = 19
	// Whether one can fly past its heart and wonder why.
	protected readonly isPassed: boolean = true
	// Until when it stands still, because a friend throws somebody at it.
	still = -9
	// One frame a bone, twelve times a second.
	frames: readonly Frame[]
	// What it was before, and how far it is on the way from there: a giant that moves a lot is drawn between the two.
	before: readonly Frame[]
	share = 1

	private tick = -1

	constructor(n: number, stand: Stand, body: Body) {
		this.n = n
		this.s = stand.s
		this.x = stand.x
		this.y = stand.y
		this.isTall = stand.isTall
		this.size = stand.isTall ? Number.max(TALL_SIZE, stand.size) : stand.size
		this.grown = stand.size
		this.front = 9 * this.size
		this.heart = CHEST * (stand.isTall ? this.size : 1)
		this.reach = 5.2 * this.size ** 0.85
		this.foot = stand.y + this.heart - CHEST * this.size
		this.body = body
		this.frames = body.rest
		this.before = body.rest
	}

	// A friend throws somebody at it: it stands still until that moment of the game.
	wait(until: number) {
		this.still = until
	}

	// Whether whoever was too slow for it is flicked back, and a friend throws them again. A heart that asks for more than speed is not won by a throw.
	canRetry() {
		return this.isTall || !this.isTrial
	}

	// The game's clock jumps by so many seconds.
	retime(seconds: number) {
		this.hit += seconds
		this.still += seconds
	}

	// The body at this twelfth of a second, as a new list: the same one is not drawn anew. It stays in a ball half as large again as the one around its clay. `near` is 0 far away and 1 when you are there.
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

	// How far the heart is from a rider: along the way, up and across.
	protected ahead(rider: Rider) {
		return this.s - this.front - rider.s
	}

	protected above(rider: Rider) {
		return Number.decrement(this.y + this.heart - rider.y)
	}

	protected across(rider: Rider) {
		return this.x + this.aside - rider.x
	}

	// How wide the dark patch under it is.
	shadow() {
		return (this.dark - 7 * this.up) * this.size
	}

	away(rider: Rider) {
		return Math.hypot(this.s - this.front - rider.s, this.above(rider))
	}

	// Whether this rider, just before the heart, flies past it if the thumb stays as it is and nothing draws them in.
	misses(rider: Rider) {
		const ahead = this.ahead(rider)
		if (
			!this.isPassed ||
			!rider.air ||
			!Number.between(ahead, {maximum: 32, minimum: 14}) ||
			rider.vs < 20 ||
			this.up > 0.2
		) {
			return false
		}
		if (rider.sure && this.draws(rider) && !this.isBeyond(rider)) return false
		const left = ahead / rider.vs
		const falls = rider.feel.gravity * (rider.hold ? rider.feel.dive : 1)
		const above = this.above(rider) - rider.vy * left + (falls / 2) * left * left
		return Math.hypot(above, this.across(rider) - rider.vx * left) > this.reach + 5
	}

	// Towards the heart, or `short` metres below it.
	protected pull(rider: Rider, dt: number, short = 0) {
		if (this.isBeyond(rider)) return
		const left = Number.max(0.1, this.ahead(rider) / Number.max(rider.vs, 20))
		rider.nudge(
			0,
			clamp((this.across(rider) / left - rider.vx) * 4, -40, 40) * dt,
			clamp(((this.above(rider) - short) / left + 16 * left - rider.vy) * 7, -70, rider.hold ? 170 : 95) * dt
		)
	}

	// A thumb that comes down right before the heart means the heart, not the grass below it. One that is there for long dives under it.
	protected grabs(rider: Rider) {
		return (
			!rider.hold ||
			(rider.eased &&
				rider.held < FRESH &&
				Number.between(this.ahead(rider), {maximum: 48, minimum: 0}) &&
				Math.abs(this.above(rider)) < 20 &&
				Math.abs(this.across(rider)) < 22)
		)
	}

	// Thumb up and the heart lit: it draws you in, also when you come a little short.
	draw(rider: Rider, dt: number) {
		if (rider.sure && this.draws(rider)) this.pull(rider, dt)
	}

	// Whether a lit heart draws this rider in.
	protected draws(rider: Rider) {
		const isNear = Number.between(this.ahead(rider), {maximum: 58, minimum: 0}) && Math.abs(this.above(rider)) <= 24
		return rider.air && isNear && this.grabs(rider)
	}

	// Too tall for whoever was not thrown just now.
	private isBeyond(rider: Rider) {
		return this.isTall && rider.thrown > THROWN
	}

	// One step of a rider near it.
	// oxlint-disable-next-line @deslop/lint/no-redundant-annotation -- others meet a rider in more ways than this one
	meet(rider: Rider, dt: number): Met {
		const ahead = this.ahead(rider)
		const across = this.across(rider)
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

	// Its own movement, every frame, for all people alike. It may walk: `s` and `x` are where it is.
	move(dt: number, around: Around) {
		const isUp =
			around.now > this.still &&
			Array.some(around.people, rider => this.hops(rider) || this.stays(rider)) &&
			!Array.some(around.people, rider => this.waits(rider))
		this.up = clamp(this.up + (isUp ? dt / 0.32 : -dt / 0.3), 0, 1)
	}

	// What a rider gets for it.
	answer(rider: Rider, met: Met, now: number) {
		if (met === 'breaks') {
			rider.through(this.grown)
			return
		}
		this.hit = now
		rider.bounce()
	}

	// Which part of it a bone belongs to, 0 for the whole giant.
	partOf(bone: number) {
		return pipe(
			this.bones,
			Array.findFirstIndex(own => own === bone),
			Option.match({onNone: Function.constant(0), onSome: Number.increment})
		)
	}

	// That part of it is gone.
	lose(part: number) {
		MutableHashSet.add(this.lost, part)
	}

	// Whether knocking this part out helps whoever comes behind, so the computer's riders do it.
	helps(part: number, _person: Rider) {
		return part % 3 === 1 && this.isTrial
	}

	// Where across the way somebody steers who goes for the heart, and where the ride takes you by itself.
	target(rider: Rider, home: number) {
		return this.isTrial && this.s - rider.s < 165 ? this.x + this.aside : home
	}

	drift(rider: Rider, home: number) {
		return this.isWide && this.s - rider.s < 110 ? rider.x : home
	}

	isLow(rider: Rider) {
		return this.s - rider.s < this.low
	}

	// Whether the thumb is down now, if the giant itself says when.
	thumb(rider: Rider) {
		const ahead = this.s - rider.s
		return Array.isReadonlyArrayEmpty(this.tune) || ahead > 160 ? Option.none() : Option.some(isDown(this.tune, ahead))
	}

	// The heart is yours: the computer's riders dive under it.
	duck(rider: Rider, dt: number) {
		if (rider.air && this.s - rider.s < 60 && rider.y > this.y + 11) rider.nudge(0, 0, -60 * dt)
	}
}
