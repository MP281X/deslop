// A bird on four long legs, its heart on a cord just over the grass. Stay low, and go for where it swings.
import {Array, Number} from 'effect'

import {Beast, goes} from './beast.ts'
import type {Mood} from './beast.ts'
import type {Body, GiantKind, Met} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import {colours} from '#rig/colours.ts'
import {limb} from '#rig/poses.ts'
import {at, back, clamp, frame, put, scaled, strut, sub, times} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Metres over the grass.
const LOW = 4.2
// Metres to each side.
const WIDE = 8
// Seconds there and back.
const SWING = 3.4
const TALL = 1.92
// Where each leg begins, where its foot stands, and when it takes its step.
const LEGS: readonly {readonly hip: Vector; readonly step: number; readonly x: number; readonly z: number}[] = [
	{hip: [-0.14, 0, 0.1], step: 0, x: -0.74, z: 0.6},
	{hip: [0.14, 0, 0.1], step: 0.5, x: 0.74, z: 0.6},
	{hip: [-0.14, 0, -0.1], step: 0.75, x: -0.74, z: -0.6},
	{hip: [0.14, 0, -0.1], step: 0.25, x: 0.74, z: -0.6}
]

export const CORD = 1.6
export const STILTS = {body: 0, cord: 10, head: 1, heart: 11, legs: [2, 4, 6, 8]} as const

type Pose = {
	readonly beat: number
	readonly heart: Vector
	readonly high: number
	readonly nod: number
	readonly sway: number
	readonly toes: readonly Vector[]
	readonly yaw: number
}

function stiltsFrames(pose: Pose) {
	const body = put([pose.sway, pose.high, 0], pose.yaw * 0.3, 0, -pose.sway * 0.8)
	const knot = at(body, 0, -0.16, 0.02)
	return [
		body,
		times(body, put([0, -0.02, 0.2], pose.yaw * 0.7, 0.35 - pose.nod)),
		...Array.flatMap(LEGS, (one, n) => {
			const [x, y, z] = one.hip
			const leg = limb(at(body, x, y, z), pose.toes[n] ?? [one.x, 0, one.z], [0.86, 2.42], [x * 9, 4, z * 6])
			return [leg.up, leg.low]
		}),
		strut(knot, pose.heart, CORD),
		scaled(frame(pose.heart, sub(knot, pose.heart), [1, 0, 0]), pose.beat)
	]
}

export const STILTS_REST = stiltsFrames({
	beat: 1,
	heart: [0, TALL - 0.16 - CORD, 0.02],
	high: TALL,
	nod: 0,
	sway: 0,
	toes: [],
	yaw: 0
})

const PAINT = colours(
	'#4a2c4f #2e1b38 #6b4a63 #e2c07a #efe6d4 #ff4326 #17141f #ffd98a #ff7a3c #8d5a78 #c98b9b #3a2440 #d9a03a #f7efe0 #7a3b52 #b7a0a8'
)

const BODY: Body = {
	colours: () => PAINT,
	figure: 'stilts',
	// The cord is cut: legs snap from the foot up and fall outwards like trees, the body comes tumbling after you.
	fling: (from, loose) => {
		const [x, y, z] = from
		if (Math.hypot(x, z) < 0.36 && y > 1.2) {
			return {
				by: [loose.vs * 0.95 + loose.chance(1) * 8, x * 30 + loose.chance(2) * 6, 4 + loose.chance(3) * 8],
				drag: 0,
				falls: 46,
				spin: [loose.chance(4) * 6 - 5, loose.chance(5) * 3, loose.chance(6) * 4],
				wait: 0.12
			}
		}
		const out = 6 + y * 13
		return {
			by: [
				loose.vs * 0.35 - Math.sign(z) * out * 0.5 + loose.chance(1) * 5,
				Math.sign(x) * out + loose.chance(2) * 5,
				9 + loose.chance(3) * 9
			],
			drag: 0,
			falls: 34,
			spin: [Math.sign(z) * 2.4, loose.chance(5) * 2, -Math.sign(x) * 2.4],
			wait: 0.02 + y * 0.13
		}
	},

	haze: 0.5,
	pieces: 'rubble',
	rest: Array.map(STILTS_REST, back),
	shape: 'whole',
	size: 25.5,
	whole: [STILTS.head]
}

class Stilts extends Beast {
	override readonly low = 95
	override front = 0
	override heart = LOW
	protected override readonly dark = 6

	protected sway(now: number) {
		const swing = Math.sin((now / SWING) * 6.2832 + this.n * 2)
		// Knocked too softly it flies up and comes down again.
		const kick = Math.exp(Number.min(0, this.hit - now) * 1.2)
		this.aside = swing * WIDE
		this.heart = this.land.height(this.x + this.aside, this.s) - this.y + LOW + swing * swing * 0.8 + kick * 14
	}

	protected touch(rider: Rider, dt: number) {
		const ahead = this.ahead(rider)
		if (!Number.between(ahead, {maximum: 62, minimum: -5.2})) return 'misses'
		if (this.isAt(rider, 6, 0.82)) return goes(rider)
		if (!rider.sure || !rider.hold || ahead < 2 || Math.abs(this.across(rider)) > 9) return 'misses'
		if (rider.air) this.guide(rider, dt, 45)
		else rider.nudge(0, clamp(((this.across(rider) * rider.vs) / ahead - rider.vx) * 5, -46, 46) * dt, 0)
		return 'misses'
	}

	// However large the bird, its heart stays at the grass.
	override grow(by: number) {
		this.size *= by
	}

	override answer(rider: Rider, met: Met) {
		if (met === 'breaks') {
			rider.spur(40, 9)
		} else if (met === 'bounces') {
			this.hit = this.now
			rider.bump(0.75)
		} else {
			super.answer(rider, met)
		}
	}

	// Where it swings by the time you are there.
	override target(rider: Rider, home: number) {
		const now = this.now
		this.sway(now + clamp((this.s - rider.s) / Number.max(rider.vs, 25), 0, 3))
		const x = super.target(rider, home)
		this.sway(now)
		return x
	}

	protected stand(mood: Mood) {
		return stiltsFrames({
			beat: mood.beat,
			heart: this.heartInside(),
			high: TALL + Math.sin(mood.time * 2.7) * 0.03 + mood.laugh * 0.05,
			nod: mood.nod - 0.3 * mood.near,
			sway: Math.sin(mood.time * 1.36 + this.n) * 0.09,
			toes: Array.map(LEGS, foot => {
				const turn = (mood.time / 1.15 + this.n + foot.step) % 1
				const z = foot.z + Math.sin(turn * 6.283 + 1.2) * 0.07
				const lift = Number.max(0, Math.sin(turn * 6.283) - 0.35) * 0.42
				return [foot.x, this.grass(foot.x, z) + lift, z] satisfies Vector
			}),
			yaw: mood.yaw + Math.sin(mood.time * 0.8) * 0.2
		})
	}
}

export const stilts: GiantKind = {
	body: BODY,
	giant: (n, stand, land) => new Stilts(n, stand, {body: BODY, land}),
	id: VariantId.make('stilts'),
	name: 'Stilts'
}
