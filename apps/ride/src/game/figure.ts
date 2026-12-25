// One rider with a body: what it shows, twelve times a second, and where it is, every frame. A look draws exactly this.
import {Array, Function, Number, Option, Schema} from 'effect'

import {Rider, SLOWEST, quicker} from './rider.ts'
import type {Knack, Sliders, Spot} from './rider.ts'
import {Wake} from './wake.ts'

import type {Ground} from '#land/ground.ts'
import {RIDER_BONES, RIDER_POSES, blend, riderFrames} from '#rig/poses.ts'
import type {RiderPose} from '#rig/poses.ts'
import {at, clamp, grown, mix, spin} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'
import {Mark, REACH} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'
import type {Drive, Steering} from '#steering/drive.ts'

// Without news for this long a rider is nobody's: whoever draws it rides it.
const LOST = 5
// Further away than this it does not glide there, it is there.
const APART = 150
// So long after the last news the computer steers a rider, and looks up twenty times a second.
const QUIET = 0.35
const BLINK = 0.05
// So many seconds somebody rides with nothing but their thumb, and friends who throw. Then their gift wakes, and they climb on friends and take their hands.
const LEARNS = 25
// How much larger than life the riders are.
export const GROWN = 1.75
// A rider without a gift.
export const PLAIN: Build = {board: 1, hands: 1, size: 1}

// Where a game begins: two hills to try the thumb on, and then the first giant.
export const START = -230

// How large a gift makes the rider, its board and its hands.
export type Build = {readonly board: number; readonly hands: number; readonly size: number}

// What a gift is to the one who carries it.
export type Given = {readonly body: Build; readonly knack: Knack}

// What a rule between riders can have a body do.
export type Struck = typeof Struck.Type
const Struck = Schema.Literals(['carry', 'hands', 'stand'])

// Where the neck was, and when: the scarf lies along the way it flew.
type Neck = {readonly s: number; readonly time: number; readonly x: number; readonly y: number}

// To the centimetre, and never further than a mark may say: one variant gone wild must not end the game for everybody.
function within(value: number, reach: number) {
	return clamp(Number.round(value, 2), -reach, reach)
}

function isFar(from: Spot, to: Spot) {
	return Math.hypot(from.s - to.s, from.y - to.y) >= APART
}

export class Figure {
	readonly place: Place
	readonly rider: Rider
	drive: Drive
	// Somebody else's rider: how long ago it was heard of, and where it really is while the picture glides there.
	silent = LOST
	really: Spot = {s: 0, x: 0, y: 0}
	// How slow this rider's time runs, for a broken heart.
	slow = 1

	// Seconds since this person's thumb came down, 0 for the computer's riders and while nobody plays.
	rode = 0
	// Seconds without a person's thumb while they play. While the computer shows how it goes they don't count on.
	idle = 0

	// How far behind you the computer rides, on which side, and where it runs to break your fall.
	readonly behind: number
	readonly lane: number
	// People ride side by side, not inside each other.
	readonly home: number
	// Which giant a friend last threw it at, and who.
	private flight = Option.none<{readonly by: Place; readonly giant: number}>()
	readonly under = {isSure: false, s: 0, until: -1, x: 0}

	// Seconds left of a blow, a cheer and a somersault; when the cheer starts, and until when the arms wave.
	smash = 0
	cheer = 0
	cheerAt = 0
	flip = 0
	waveUntil = -1
	// What a rule between riders has the body do, and until when.
	private struck: {readonly pose: Struck; readonly until: number} = {pose: 'stand', until: -1}
	// 1 for a person, 0 for the computer: what wakes a rider out of stone, or puts it back.
	person = 0

	// For drawing. The matrix runs along x, y and -s. Near is 0 for somebody the eye is about to pass through.
	frames: readonly Frame[]
	matrix: Frame = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
	eyes = 1
	near = 1
	clock = 0
	private trail: Neck[] = []
	readonly past = new Wake()
	readonly seed: number
	// How it differs from others, for its gift.
	body = PLAIN
	private given: Given = {body: PLAIN, knack: Function.constVoid}
	private isAwake = true
	// The friend whose ribbon holds this one in this step, or itself.
	private tied: Figure = this
	// For drawing: how far the cape is spread and how far a ribbon is out, 0 to 1, and whose it is or was.
	wing = 0
	hang = 0
	knot: Figure = this

	private readonly land: Ground
	private pose: RiderPose = RIDER_POSES.ride
	private shown = 'ride'
	private tick = -1
	private pitch = 0

	constructor(place: Place, steering: Steering, land: Ground) {
		const s = START + ([4, 17, 24, 32][place] ?? 0)
		const x = [0, -6.5, 6, 9.5][place] ?? 0
		this.place = place
		this.land = land
		this.rider = new Rider(s, x, land.height(x, s))
		this.drive = steering.drive(this.rider, land)
		this.behind = [0, 12, 21, 32][place] ?? 0
		this.lane = [-10, -6.5, 6, 9.5][place] ?? 0
		this.home = [0, -2.6, 2.6, -5][place] ?? 0
		this.seed = place * 5 + 2
		this.frames = riderFrames(this.pose)
	}

	// Everything its gift is to itself: how it looks, and what it changes before each step.
	wear(given: Given) {
		this.given = given
		this.isAwake = !this.isNew()
		this.body = this.isAwake ? given.body : PLAIN
		this.rider.knack = this.isAwake ? given.knack : Function.constVoid
	}

	// Somebody whose thumb came down for the first time a moment ago.
	isNew() {
		return this.rode > 0 && this.rode < LEARNS
	}

	// A step begins, still without what gifts do to it. Says whether its own woke up now.
	begin(dt: number, sliders: Sliders) {
		const isChanged = this.isAwake === this.isNew()
		if (isChanged) this.wear(this.given)
		this.tied = this
		this.rider.begin(dt, sliders)
		return isChanged && this.isAwake
	}

	tie(friend: Figure) {
		this.tied = friend
	}

	isTied() {
		return this.tied !== this
	}

	// The computer's rider, or a friend's, is set down somewhere else: the scarf starts anew there.
	forget() {
		this.trail = []
		this.past.forget()
	}

	// The computer's rider runs to where its friend comes down, or keeps its place near them.
	follow(leader: Figure, now: number, dt: number, early: number) {
		const left = this.under.until - now
		if (left > 0) {
			const pace = clamp((this.under.s + 0.5 - this.rider.s) / Number.max(left, 0.08), 16, 95)
			this.drive.steer({aim: this.rider.aim, hold: true})
			this.rider.along += (pace - this.rider.along) * clamp(dt * 9, 0, 1)
			this.rider.x += (this.under.x - this.rider.x) * clamp(dt * (this.under.isSure ? 9 : 3), 0, 1)
			// It gets there in time, also where a hill would hold it back.
			if (this.under.isSure) this.rider.s += (pace - this.rider.vs) * dt
			return
		}
		if (Option.contains(leader.rider.on, this.place)) return
		const away = leader.rider.s + this.behind - this.rider.s
		const hurry = clamp((away + early) * 0.55, -26, 34) * dt
		if (this.rider.air) this.rider.vs += hurry
		else this.rider.along += hurry
		this.rider.vs = Number.max(10, this.rider.vs)
		// Too far away to matter: it comes into the picture again from the side it left.
		if (!Number.between(away, {maximum: 150, minimum: -190})) {
			this.appear(leader.rider.s - Math.sign(away) * 70, this.lane + leader.home, Number.max(30, leader.rider.speed()))
		}
	}

	// The computer's rider is on the grass here now.
	appear(s: number, x: number, along: number) {
		this.rider.s = s
		this.rider.x = x
		this.rider.y = this.land.height(x, s)
		this.rider.air = false
		this.rider.wet = false
		this.rider.wind = Option.none()
		this.rider.along = along
		this.forget()
	}

	isLost() {
		return this.silent >= LOST
	}

	lose() {
		this.silent = LOST
	}

	hear() {
		this.silent = 0
	}

	// So much longer without news. Says whether the computer looks up for it now.
	wait(dt: number) {
		const looks = Math.floor(this.silent / BLINK)
		this.silent += dt
		return this.silent > QUIET && looks !== Math.floor(this.silent / BLINK)
	}

	// Its time runs quicker again, `dt` of its own seconds after a broken heart.
	quicken(dt: number) {
		this.slow = this.slow > 0 ? quicker(this.slow, dt) : 0.14
	}

	// Where the rider stands now is where it really is; it is drawn at that other spot, unless that is far off.
	settle(drawn: Spot) {
		this.really = this.rider.spot()
		if (isFar(drawn, this.really)) this.forget()
		else this.rider.put(drawn)
	}

	// One step towards where it really is, from `was` where the step before drew it and `before` where it really was: never back, never in a jump.
	glide(was: Spot, before: Spot, dt: number) {
		this.settle(was)
		if (isFar(was, this.really)) return
		const share = 1 - Math.exp(-dt * 11)
		const ran = this.really.s - before.s
		const least = this.rider.vs < 0 ? -40 * dt : Number.min(ran, SLOWEST * 0.5 * this.slow * dt)
		this.rider.s = was.s + clamp(ran + (before.s - was.s) * share, least, Number.max(ran, 0) + 32 * dt)
		// As quick as any steering crosses the valley.
		this.rider.x = was.x + this.really.x - before.x + clamp((before.x - was.x) * share, -44 * dt, 44 * dt)
		const ground = this.land.height(this.rider.x, this.rider.s)
		const goal = this.rider.air ? Number.max(ground, this.really.y) : ground
		const near = was.y + this.really.y - before.y
		// High up it may have a long way to go.
		const most = (26 + Math.abs(goal - near)) * dt
		this.rider.y = Number.max(ground, near + clamp((goal - near) * share, -most, most))
	}

	// A giant broke: everybody cheers, and who broke it hits first.
	celebrate(moment: number, blow: number) {
		this.cheer = 1.1
		this.cheerAt = moment
		this.smash = blow
	}

	// The computer's rider is there at that moment of the game, whatever lies between.
	run(s: number, x: number, until: number) {
		this.under.s = s
		this.under.x = x
		this.under.until = until
		this.under.isSure = true
	}

	// A friend throws it at this giant.
	thrownAt(giant: number, by: Place) {
		this.flight = Option.some({by, giant})
	}

	isThrownBy(place: Place, giant: number) {
		return Option.exists(this.flight, flight => flight.by === place && flight.giant === giant)
	}

	// Arms up until that moment: land on me.
	wave(until: number) {
		this.waveUntil = until
	}

	// One at a time: what a late word repeats turns on as it was.
	somersault() {
		if (this.flip === 0) this.flip = 1
	}

	// The game's clock jumps by so many seconds.
	retime(seconds: number) {
		this.cheerAt += seconds
		this.waveUntil += seconds
		this.under.until += seconds
		this.struck = {pose: this.struck.pose, until: this.struck.until + seconds}
	}

	// Arms up for somebody it has just done something for.
	greet(now: number) {
		this.cheer = Number.max(this.cheer, 0.7)
		this.cheerAt = now
	}

	// Somebody jumped off these shoulders.
	carried(now: number) {
		this.rider.tread()
		this.greet(now)
		this.under.until = -1
	}

	// The next picture shows a new pose at once instead of at the next twelfth of a second.
	wake() {
		this.tick = -1
	}

	// What the other machines hear of it.
	mark() {
		return Mark.make({
			aim: within(this.rider.aim, 1),
			air: this.rider.air,
			hold: this.rider.hold,
			hurt: within(this.rider.hurt, 9),
			idle: within(this.idle, 9),
			on: this.rider.on,
			rode: within(this.rode, LEARNS),
			s: within(this.rider.s, REACH.along),
			slow: within(this.slow, 1),
			speed: within(this.rider.along, REACH.speed),
			sure: this.rider.sure,
			thrown: within(this.rider.thrown, 9),
			vs: within(this.rider.vs, REACH.speed),
			vx: within(this.rider.vx, REACH.speed),
			vy: within(this.rider.vy, REACH.speed),
			x: within(this.rider.x, REACH.across),
			y: within(this.rider.y, REACH.up)
		})
	}

	// Rides on from there. The scarf stays: only a jump starts it anew.
	take(mark: Mark) {
		if (mark.thrown < 0.4 && this.rider.thrown > 0.5) this.somersault()
		this.rider.take(mark)
		this.drive.isThumb = mark.rode > 0
		this.drive.arrive()
		this.silent = 0
		this.idle = mark.idle
		this.rode = mark.rode
		this.slow = mark.slow
	}

	strike(pose: Struck, until: number) {
		this.struck = {pose, until}
	}

	// Stands on somebody, carries them or holds their hand.
	isStruck(now: number) {
		return this.struck.until > now
	}

	private inAir() {
		if (this.rider.hold) return 'dive'
		return this.rider.vy > 3 ? 'fly' : 'soar'
	}

	private showing(now: number) {
		if (this.isStruck(now)) return this.struck.pose
		if (this.rider.hurt < 0.8) return 'hurt'
		if (this.rider.air && this.rider.hold && this.rider.thrown > 0.4) return 'dive'
		if (Option.isSome(this.rider.wind)) return 'soar'
		if (this.smash > 0) return 'hit'
		if (this.cheer > 0 || this.waveUntil > now) return 'cheer'
		if (this.rider.thrown < 0.5) return 'throw'
		if (this.rider.air) return this.inAir()
		if (this.rider.sinceLand < 0.17) return 'land'
		return this.rider.hold ? 'dive' : 'ride'
	}

	// What the body does. `tick` counts twelfths of a second.
	show(tick: number, now: number) {
		if (this.tick === tick) return
		this.tick = tick
		const showing = this.showing(now)
		this.pose = blend(this.pose, RIDER_POSES[showing], this.shown === showing ? 0.55 : 0.68)
		this.shown = showing
		const wave = (rate: number, from: number) => Math.sin(tick * rate + this.seed * 7 + from)
		const [pitch, roll, lift] = this.pose.board
		const [mouth, brow, tail] = this.pose.face
		const [hx, hy, hz] = this.pose.hip
		const [lx, ly, lz] = this.pose.left
		const [rx, ry, rz] = this.pose.right
		const [sx, , sz] = this.pose.spine
		const low = this.rider.air ? 0 : this.rider.squash * 0.1
		this.frames = riderFrames({
			...this.pose,
			board: [pitch, roll - clamp(this.rider.vx * 0.022, -0.35, 0.35), lift],
			face: [mouth, tick % 41 === this.seed % 41 ? -1 : brow, tail + wave(2.1, 3) * 0.22 * (0.4 + this.rider.vs / 60)],
			hip: [hx, Number.max(0.26, hy + wave(1.1, 0) * 0.012 - low), hz],
			left: [lx, ly + wave(1.7, 1) * 0.03, lz],
			right: [rx, ry + wave(1.9, 2) * 0.03, rz],
			spine: [sx + clamp(this.rider.vx * 0.012, -0.2, 0.2), 0, sz]
		})
		if (this.body !== PLAIN) {
			this.frames = Array.map(this.frames, (frame, bone) => {
				if (bone === RIDER_BONES.board) return grown(frame, this.body.board)
				return bone === RIDER_BONES.handL || bone === RIDER_BONES.handR ? grown(frame, this.body.hands) : frame
			})
		}
		const open = showing === 'dive' ? 0.72 : 1
		this.eyes = tick % 37 === (this.seed * 11) % 37 ? 0.12 : open
	}

	// Where the whole figure is.
	stand(dt: number) {
		const pitch = clamp(Math.atan2(this.rider.vy, this.rider.vs), -0.95, 0.9)
		this.pitch = mix(this.pitch, pitch, clamp(dt * (this.rider.air ? 6 : 18), 0, 1))
		this.flip = Number.max(0, this.flip - dt / 0.62)
		this.wing = mix(this.wing, this.rider.open ? 1 : 0, 1 - Math.exp(-dt * 9))
		if (this.isTied()) this.knot = this.tied
		this.hang = clamp(this.hang + (this.isTied() ? dt : -dt) * 5, 0, 1)
		const rest = 1 - this.flip
		const over = this.flip > 0 ? (1 - rest * rest * (3 - 2 * rest)) * 6.2832 : 0
		const m = spin(
			-Math.atan2(this.rider.vx, this.rider.vs + 8) * 0.8,
			this.pitch * (this.rider.air ? 0.8 : 1) + over,
			clamp(-this.rider.vx * 0.022, -0.4, 0.4)
		)
		// A somersault turns about the belly, not the board.
		const belly = over > 0 ? 1.35 : 0
		const squash = this.rider.air ? 0 : this.rider.squash * 0.16
		const wide = GROWN * this.body.size * this.near * (1 + squash * 0.6)
		const tall = GROWN * this.body.size * this.near * (1 - squash)
		this.matrix = [
			m[0] * wide,
			m[1] * wide,
			m[2] * wide,
			m[3] * tall,
			m[4] * tall,
			m[5] * tall,
			m[6] * wide,
			m[7] * wide,
			m[8] * wide,
			this.rider.x - m[3] * belly,
			this.rider.y + 0.1 + belly * (1 - m[4]),
			-this.rider.s - m[5] * belly
		]
		this.drape(dt)
	}

	// Where the neck was, so many pictures ago.
	neck(ago: number) {
		return this.trail[Number.decrement(this.trail.length) - ago]
	}

	necks() {
		return this.trail.length
	}

	private drape(dt: number) {
		const chest = this.frames[RIDER_BONES.chest] ?? this.matrix
		const [x, y, z] = at(this.matrix, ...at(chest, -0.09, 0.27, 0))
		this.clock += dt
		this.past.note(this.rider, this.clock)
		// After a jump the scarf starts anew.
		if (Math.abs((this.neck(0)?.s ?? -z) + z) > 40) this.trail = []
		if (dt === 0 && Array.isArrayNonEmpty(this.trail)) return
		if (this.trail.length >= 240) this.trail = Array.takeRight(this.trail, 90)
		this.trail[this.trail.length] = {s: -z, time: this.clock, x, y}
	}
}
