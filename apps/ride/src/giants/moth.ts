// A moth, high in the air. Come fast, thumb off, and its wings lift you up to its heart. It flies at fire: whoever burns ahead of you draws it down, and it is yours.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {Beast, goes} from './beast.ts'
import type {Mood} from './beast.ts'
import type {Around, Body, GiantKind, Met} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import {colours} from '#rig/colours.ts'
import {back, clamp, mix, put, scaled, smooth, times} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// How high its heart hangs.
const HIGH = 43
// How much higher when somebody comes.
const SHY = 27
// How high when fire drew it down.
const DRAWN = 17
// Metres to each side.
const WIDE = 6
// Seconds there and back, and a wingbeat.
const SWING = 7
const BEAT = 0.95
// Its wings lift whoever is so near before it.
const BEFORE = 62
// And so near its middle.
const BESIDE = 15
// A rider who is too slow stays so many metres short.
const SHORT = 16

export const MOTH = {body: 0, head: 1, heart: 7, legs: [8, 9], lows: [4, 5], tail: 6, wings: [2, 3]} as const

type Pose = {
	readonly beat: number
	readonly flap: number
	readonly late: number
	readonly nod: number
	readonly sway: number
	readonly yaw: number
}

// Its own space begins at its heart.
function mothFrames(pose: Pose) {
	const body = put([0, 0, -0.14], 0, 0, pose.sway)
	return [
		body,
		times(body, put([0, 0.42, 0.04], pose.yaw, pose.nod)),
		...Array.map([-1, 1], side =>
			times(body, put([side * 0.12, 0.24, -0.06], -side * pose.flap * 0.55, 0, side * pose.flap))
		),
		...Array.map([-1, 1], side =>
			times(body, put([side * 0.1, 0.02, -0.08], -side * pose.late * 0.45, 0, side * pose.late * 0.8))
		),
		times(body, put([0, -0.16, -0.06], 0, 0.25 + pose.late * 0.15)),
		scaled(times(body, put([0, 0, 0.14])), pose.beat),
		...Array.map([-1, 1], side => times(body, put([side * 0.1, -0.08, 0.1], 0, pose.late * 0.3)))
	]
}

export const MOTH_REST = mothFrames({beat: 1, flap: 0, late: 0, nod: 0, sway: 0, yaw: 0})

const PAINT = colours(
	'#b273b4 #6b3f8a #f7e3b4 #f0b850 #efe6d4 #ff4326 #17141f #ffd98a #ff7a3c #d98fae #fff0cf #3a2150 #e2784f #7fc0c0 #c26a94 #f7efe0'
)

const BODY: Body = {
	colours: () => PAINT,
	figure: 'moth',
	// Its wings go to pieces like leaves and sail round you while you fall.
	fling: (from, loose) => {
		const side = from[0] < 0 ? -1 : 1
		if (Number.between(loose.bone, {maximum: 5, minimum: 2})) {
			return {
				by: [loose.vs * 0.7 + loose.chance(1) * 16, side * 14 + loose.chance(2) * 26, 12 + loose.chance(3) * 18],
				drag: 1.1,
				falls: 9,
				spin: [loose.chance(4) * 5, loose.chance(5) * 5, side * 3 + loose.chance(6) * 4],
				wait: Math.abs(from[0]) * 0.12
			}
		}
		return {
			by: [loose.vs * 0.5 + loose.chance(1) * 10, loose.chance(2) * 24, 10 + from[1] * 20 + loose.chance(3) * 10],
			drag: 0,
			falls: 30,
			spin: [loose.chance(4) * 6, loose.chance(5) * 4, loose.chance(6) * 6],
			wait: 0
		}
	},

	haze: 0.5,
	pieces: 'rubble',
	rest: Array.map(MOTH_REST, back),
	shape: 'whole',
	size: 25.5,
	whole: [MOTH.head]
}

class Moth extends Beast {
	override readonly early = 40
	override front = 5
	override heart = HIGH
	// Nothing of it stands on the ground.
	protected override readonly dark = 0
	// The wings of a larger one need more room, but it stays in reach.
	private readonly high = HIGH * Math.sqrt(this.size)
	// 0 in its place, 1 down at the fire, and how far to the side that burns.
	private down = 0
	private fire = 0
	// It is shy: the nearer somebody comes, the higher it flies. Not while it looks at a fire.
	private shy = 0

	protected sway(now: number) {
		const low = smooth(0, 1, this.down)
		this.aside = mix(Math.sin((now / SWING) * 6.2832 + this.n) * WIDE, this.fire, low)
		this.heart = mix(this.high + this.shy * SHY, DRAWN, low) + Math.sin((now / BEAT) * 6.2832) * 1.6
	}

	override move(dt: number, around: Around) {
		const burning = pipe(
			around.all,
			Array.findFirst(rider => rider.sure && Number.between(this.s - rider.s, {maximum: 30, minimum: -90})),
			Option.getOrUndefined
		)
		// Whoever it lifts already is not left hanging in the air.
		const isLured = Predicate.isNotUndefined(burning) && !Array.some(around.all, rider => this.lifts(rider))
		if (isLured) this.fire += (clamp(burning.x - this.x, -12, 12) - this.fire) * clamp(dt * 3, 0, 1)
		this.down = clamp(this.down + (isLured ? dt / 1.3 : -dt / 1.6), 0, 1)
		const isShy =
			Predicate.isUndefined(burning) &&
			Array.some(around.people, rider => Number.between(this.s - rider.s, {maximum: 70, minimum: -10}))
		this.shy = clamp(this.shy + (isShy ? dt / 0.9 : -dt / 0.9), 0, 1)
		super.move(dt, around)
	}

	override answer(rider: Rider, met: Met) {
		super.answer(rider, met)
		if (met === 'breaks') rider.hurl(Number.max(rider.vs, 44) + 8, 16)
	}

	// Not whoever bounced off and flies back.
	protected override draws(rider: Rider) {
		return (
			rider.air &&
			rider.vs > 0 &&
			Number.between(this.ahead(rider), {maximum: BEFORE, minimum: 0}) &&
			Math.abs(this.across(rider)) < BESIDE &&
			this.grabs(rider)
		)
	}

	private lifts(rider: Rider) {
		return (
			rider.sure &&
			rider.air &&
			!rider.hold &&
			rider.y > this.y + 10 &&
			Number.between(this.ahead(rider), {maximum: BEFORE, minimum: 0})
		)
	}

	protected touch(rider: Rider, dt: number) {
		const ahead = this.ahead(rider)
		if (!rider.air || !Number.between(ahead, {maximum: BEFORE, minimum: -5.2})) return 'misses'
		if (this.isAt(rider, 8.4)) return goes(rider)
		if (this.draws(rider)) {
			rider.nudge((Number.min(rider.vs, 40) - rider.vs) * dt * 2.4, 0, 0)
			this.pull(rider, dt * 0.9, rider.sure ? 0 : SHORT)
		}
		return 'misses'
	}

	protected stand(mood: Mood, rider: Rider) {
		const beat = (mood.time / BEAT) * 6.2832
		// As you come under it, it lifts its lower wings out of your way.
		const by = smooth(40, 12, this.ahead(rider))
		const [x, y, z] = this.heartInside()
		return Array.map(
			mothFrames({
				beat: mood.beat,
				flap: 0.12 + Math.sin(beat + 1.2) * 0.5 + mood.laugh * 0.2,
				late: mix(0.1 + Math.sin(beat + 0.5) * 0.42, 1.25, by),
				nod: 0.2 + mood.near * 0.3 + this.down * 0.4,
				sway: -Math.cos((mood.time / SWING) * 6.2832 + this.n) * 0.16,
				yaw: mood.yaw
			}),
			frame => times(put([x, y, z]), frame)
		)
	}
}

export const moth: GiantKind = {
	body: BODY,
	giant: (n, stand, land) => new Moth(n, stand, {body: BODY, isHigh: true, land}),
	id: VariantId.make('moth'),
	isHigh: true,
	name: 'Moth'
}
