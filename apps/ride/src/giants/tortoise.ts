// A tortoise like a hill, its heart open on its back. Get above it, then press: a slam. Too soft and its back throws you up again, but the heart is loose for you then, and your next press breaks it however soft. A friend at its nose pulls it down, and its heart lies open to whoever comes behind.
import {Array, Number} from 'effect'

import {Beast} from './beast.ts'
import type {Mood} from './beast.ts'
import type {Around, Body, GiantKind, Met} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import {colours} from '#rig/colours.ts'
import {at, back, clamp, frame, mix, put, scaled, smooth, strut, times} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How large its clay is, and in parts of it how high the heart lies and how large it is, and half the length of the shell.
const CLAY = 31.9
const TOP = 0.745
const BALL = 0.22
const LONG = 0.98
// Half its width.
const WIDE = 0.86
// The rim of the shell.
const RIM = 0.275
// Its nose.
const NOSE = 1.41
// A slam is faster than this, in metres a second.
const SLAM = 35
// How far from the heart one may land.
const MOUTH = 12.3
// So many seconds after a first knock at its heart it is loose, and any second press breaks it. Only the phone that knocked knows, and its rider is the one who comes down again.
const LOOSE = 7
// How far it tips over its hind legs.
const TIP = 0.32
// For so many seconds after somebody was at its nose.
const DOWN = 3.2
const LEGS: readonly Vector[] = [
	[-0.56, 0, 0.5],
	[0.56, 0, 0.5],
	[-0.56, 0, -0.5],
	[0.56, 0, -0.5]
]

export const TORTOISE = {head: 2, heart: 7, legs: [3, 4, 5, 6], neck: 1, shell: 0, tail: 8} as const

type Pose = {
	readonly beat: number
	readonly lift: number
	// How far its neck is out, 0 to 1.
	readonly neck: number
	readonly nod: number
	readonly step: number
	readonly tip: number
	readonly yaw: number
}

function tortoiseFrames(pose: Pose) {
	const walk = Math.sin(pose.step)
	const tipped = times(put([0, 0, -0.5], 0, pose.tip), put([0, 0, 0.5]))
	const shell = times(tipped, put([walk * 0.02, pose.lift + Math.abs(walk) * 0.015, 0], 0, 0, walk * 0.02))
	const neck = frame(
		at(shell, 0, 0.3, 0.76),
		[Math.sin(pose.yaw) * 0.8, 1.05 + pose.nod * 0.5 - pose.tip * 2, 0.9],
		[1, 0, 0]
	)
	return [
		shell,
		scaled(neck, 1, pose.neck, 1),
		put(at(neck, 0, 0.5 * pose.neck, 0), pose.yaw, -pose.nod),
		...Array.map(LEGS, (hip, leg) => {
			const [x, , z] = hip
			const up = Number.max(0, Math.sin(pose.step + (leg % 3 === 0 ? 3.14 : 0))) * 0.07
			return strut([x * 1.05, up, z * 1.05], at(shell, x, 0.36, z), 0.36)
		}),
		scaled(times(shell, put([0, TOP, 0])), pose.beat),
		times(shell, put([0, 0.3, -0.95], Math.sin(pose.step * 0.7) * 0.4))
	]
}

export const TORTOISE_REST = tortoiseFrames({beat: 1, lift: 0, neck: 1, nod: 0, step: 0, tip: 0, yaw: 0})

const PAINT = colours(
	'#3f7a3a #2b4a45 #8a6a52 #e0a53c #efe6d4 #ff4326 #17141f #ffd98a #ff7a3c #7fb03a #2f5e3a #b5653f #d98f5a #5b3b2e #f2ead2 #4d8f86'
)

const BODY: Body = {
	colours: () => PAINT,
	figure: 'tortoise',
	// Like an egg: a ring runs out from where you struck, every plate flips up and over.
	fling: (from, loose) => {
		const out = Math.hypot(from[0], from[2])
		const around = Math.atan2(from[0], from[2]) + loose.chance(1) * 0.3
		return {
			by: [
				16 - Math.cos(around) * (14 + out * 10) + loose.chance(2) * 6,
				Math.sin(around) * (16 + out * 14),
				40 - out * 16 + loose.chance(3) * 12
			],
			drag: 0,
			falls: 34,
			spin: [Math.cos(around) * 5, loose.chance(4) * 3, -Math.sin(around) * 5],
			wait: out * 0.34
		}
	},

	haze: 0.5,
	pieces: 'rubble',
	rest: Array.map(TORTOISE_REST, back),
	shape: 'whole',
	size: CLAY,
	whole: [TORTOISE.head]
}

class Tortoise extends Beast {
	override readonly isWide = false
	override readonly low = 95
	// It throws back whoever comes down on it, and that says enough.
	protected override readonly isPassed = false
	override readonly early = 40
	override front = 0
	override heart = TOP * this.clay()
	// Its shell is long: only behind it you have missed it.
	protected override past = LONG * this.clay()
	protected override readonly dark = 23
	private tip = 0
	private pulled = -9
	private neck = 1
	private knocked = -9

	override retime(seconds: number) {
		super.retime(seconds)
		this.pulled += seconds
		this.knocked += seconds
	}

	protected sway() {
		const tip = smooth(0, 1, this.tip) * TIP
		const clay = this.clay()
		this.front = (0.5 * Math.cos(tip) + TOP * Math.sin(tip) - 0.5) * clay
		this.heart = (TOP * Math.cos(tip) - 0.5 * Math.sin(tip)) * clay
	}

	// Low in front of it.
	private isAtNose(rider: Rider, from: number) {
		return (
			Number.between((this.s - rider.s) / this.clay(), {maximum: NOSE, minimum: from}) &&
			Math.abs(rider.x - this.x) < 0.59 * this.clay() &&
			rider.y < this.y + 0.43 * this.clay()
		)
	}

	override move(dt: number, around: Around) {
		if (Array.some(around.all, rider => this.isAtNose(rider, 0.8))) this.pulled = around.now
		this.tip = clamp(this.tip + (around.now - this.pulled < DOWN ? dt / 0.4 : -dt / 0.8), 0, 1)
		super.move(dt, around)
	}

	// The shell and the heart that sticks out of it, under this place.
	private top(ahead: number, across: number) {
		const clay = this.clay()
		const round = (ahead / (LONG * 0.8 * clay)) ** 2 + (across / (WIDE * 0.8 * clay)) ** 2
		if (round >= 1) return -99
		const ball = (BALL * clay) ** 2 - ahead * ahead - across * across
		const shell = RIM * clay + (this.heart - RIM * clay) * Math.sqrt(1 - round)
		return this.y + Number.max(shell, ball > 0 ? this.heart + Math.sqrt(ball) : 0)
	}

	private isInside(rider: Rider) {
		return Math.hypot(this.ahead(rider), this.across(rider)) < MOUTH * this.size ** 0.5
	}

	private isLoose(now: number) {
		return Number.between(now - this.knocked, {maximum: LOOSE, minimum: 0.3})
	}

	// Down on its back: hard into its mouth breaks the heart, anywhere else throws you off.
	private landed(rider: Rider) {
		const ahead = this.ahead(rider)
		const across = this.across(rider)
		const top = this.top(ahead, across)
		if (!Number.between(rider.y, {maximum: top, minimum: this.y + 6})) return 'misses'
		if (rider.vy > 0) {
			rider.put({s: rider.s, x: rider.x, y: top})
			return 'misses'
		}
		// A slam is a press: neither a thumb that rests nor one that never lifts. It is enough at once.
		return this.isInside(rider) && rider.hold && rider.eased && (rider.vy < -SLAM || this.isLoose(this.now))
			? 'breaks'
			: 'bounces'
	}

	protected touch(rider: Rider, dt: number) {
		// Not again on the way up from it.
		if (this.isAtNose(rider, 0.9) && (!rider.air || (rider.thrown > 0.3 && rider.vy < 20))) return 'bounces'
		const ahead = this.ahead(rider)
		if (!rider.air || !Number.between(ahead, {maximum: 48, minimum: -0.8 * this.clay()})) return 'misses'
		// A friend holds it down. Whoever it threw off its own nose is not that friend: the larger it is, the longer they fly.
		if (this.tip > 0.5 && rider.sure && rider.eased && rider.thrown > 2.5 * this.size) {
			if (this.isAt(rider, BALL * this.clay() + 2)) return 'breaks'
			this.draw(rider, dt)
		}
		if (rider.hold && rider.eased && rider.thrown > 0.4 && Number.between(ahead, {maximum: 24, minimum: -6})) {
			this.guide(rider, dt, 34)
		}
		return this.landed(rider)
	}

	override answer(rider: Rider, met: Met) {
		if (met === 'breaks') {
			rider.hurl(Number.max(rider.vs, 52), 44)
			rider.light()
		} else if (met === 'bounces') {
			this.hit = this.now
			if (rider.air && this.isInside(rider)) this.knocked = this.now
			this.throwOff(rider)
		} else {
			super.answer(rider, met)
		}
	}

	// Nobody slides under it: its nose throws you over its back. From its back you fall upwards.
	private throwOff(rider: Rider) {
		const ahead = this.ahead(rider)
		if (this.isAtNose(rider, 0.8)) {
			const along = clamp((ahead - 6) / 0.55, 20, clamp(rider.vs, 38, 62))
			const seconds = (ahead - 6) / along
			// Slow, one only just gets over it, but never touches it.
			const over = BALL * this.clay() + mix(1, 9, smooth(38, 52, rider.speed()))
			const high = this.y + this.heart + over - rider.y
			rider.hurl(along, high / seconds + 16 * seconds)
			return
		}
		rider.put({s: rider.s, x: rider.x, y: Number.max(rider.y, this.top(ahead, this.across(rider)) + 0.1)})
		rider.boing(
			clamp(ahead / 0.62, 26, 38),
			clamp(24 + Math.abs(rider.vy) * 0.12, 24, 32) * 1.12 * Math.sqrt(Number.max(1, this.size))
		)
	}

	protected stand(mood: Mood, rider: Rider) {
		const clay = this.clay()
		const flinch = Math.exp(Number.min(0, this.hit - mood.time) * 4)
		const over = smooth(3.3 * clay, 1.95 * clay, Math.hypot(this.s - rider.s, rider.x - this.x))
		this.neck = mix(this.neck, 1 - over * 0.8, 0.4)
		return tortoiseFrames({
			// Loose, it swells and hammers.
			beat: this.isLoose(mood.time) ? 1.2 + 0.16 * Math.sin(mood.time * 24) : mood.beat,
			lift: -flinch * 0.03 + Math.abs(mood.laugh) * 0.05,
			neck: this.neck + flinch * 0.5,
			nod: mood.nod + flinch * 0.9,
			step: mood.time * 1.7 + this.n,
			tip: smooth(0, 1, this.tip) * TIP,
			yaw: mood.yaw + Math.sin(mood.time * 0.7) * 0.15
		})
	}
}

export const tortoise: GiantKind = {
	body: BODY,
	giant: (n, stand, land) => new Tortoise(n, stand, {body: BODY, isHigh: false, land}),
	id: VariantId.make('tortoise'),
	isHigh: false,
	name: 'Tortoise'
}
