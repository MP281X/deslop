// Heads upon heads, and the heart in a cage between them. Fly in at the height of the cage. A fast hit knocks a head out and all above drop one place, so a friend brings the heart down to you.
import {Array, Function, MutableHashSet, Number, Option, pipe} from 'effect'

import {Beast, goes} from './beast.ts'
import type {Mood} from './beast.ts'
import type {Around, Body, GiantKind, Met} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import type {Stand, Ground} from '#land/ground.ts'
import {colours} from '#rig/colours.ts'
import {back, clamp, put, scaled, times} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

const CLAY = 25.5
// Metres a head is high.
const HIGH = 10
// From its middle to its face.
const DEEP = 7
// And to its ears.
const WIDE = 9
// The heart of a larger one hangs no higher than this.
const TOP = 42
// So long the heads above hang in the air until you are through.
const HANG = 0.42
// From so many metres above or below the heart it draws you in.
const FROM_NEAR = 5
// And from so many when a head is out.
const FROM_FAR = 18

export const TOTEM = {cage: 2, heads: [0, 1, 3, 4], heart: 5} as const
// The same in its clay.
const TALL = HIGH / CLAY

const GONE = scaled(put([0, 0, 0]), 0)
export const TOTEM_REST: readonly Frame[] = [
	...Array.makeBy(5, place => put([0, (place + 0.5) * TALL, 0])),
	put([0, 2.5 * TALL, 0.18])
]

const PAINT = colours(
	'#c8793f #6b3f3a #4a8f8a #e8b54a #efe6d4 #ff4326 #17141f #ffd98a #ff7a3c #7fa650 #a8553a #3c2a3c #f2d49a #f7efe0 #2f6a72 #d9c9a4'
)

const BODY: Body = {
	colours: () => PAINT,
	figure: 'totem',
	// Skittles: every head whole, one after the other, the top one last and highest.
	fling: (from, loose) => {
		if (loose.part > 0) {
			return {
				by: [loose.vs * 1.1 + loose.chance(1) * 2, loose.side * 16 + loose.chance(2) * 2, 13 + loose.chance(3) * 2],
				drag: 0,
				falls: 36,
				spin: [-5, 1, -loose.side * 2],
				wait: 0
			}
		}
		if (loose.bone === TOTEM.cage || loose.bone === TOTEM.heart) {
			const around = Math.atan2(from[0], from[1] - 2.5 * TALL)
			return {
				by: [loose.vs * 0.35 + loose.chance(1) * 12, Math.sin(around) * 34, 12 + Math.cos(around) * 26],
				drag: 0,
				falls: 32,
				spin: [loose.chance(4) * 7, loose.chance(5) * 5, loose.chance(6) * 7],
				wait: 0
			}
		}
		const way = loose.bone % 2 === 0 ? -1 : 1
		return {
			by: [
				loose.vs * (0.62 + loose.bone * 0.06) + loose.chance(1) * 3,
				way * (12 + loose.bone * 3) + loose.chance(2) * 3,
				10 + loose.bone * 9
			],
			drag: 0,
			falls: 36,
			spin: [-3.4, 0.6, -way * 1.4],
			wait: 0.05 * Math.abs(loose.bone - TOTEM.cage)
		}
	},

	haze: 0.5,
	pieces: 'rubble',
	rest: Array.map(TOTEM_REST, back),
	shape: 'whole',
	size: CLAY,
	whole: [3, 4, 1, 0]
}

// One of the five, from below: its bone, and how high its lower edge is above the feet.
type Head = {readonly bone: number; readonly part: number; y: number}

class Totem extends Beast {
	override readonly bones = TOTEM.heads
	override readonly isHard = true
	override readonly isWide = false
	override readonly low = 95
	protected override readonly isHigh = true
	override readonly early = 70
	override front = 4
	private heads: readonly Head[]
	private readonly cage: Head
	private until = -9
	private falling = 0

	constructor(n: number, stand: Stand, options: {readonly body: Body; readonly land: Ground}) {
		super(n, stand, options)
		this.cage = {bone: TOTEM.cage, part: 0, y: 0}
		this.heads = this.pile(TOTEM.heads.length)
		this.sway()
	}

	private pile(place: number) {
		this.cage.y = place * HIGH * this.size
		const others: readonly Head[] = Array.map(TOTEM.heads, (bone, n) => ({
			bone,
			part: Number.increment(n),
			y: (n < place ? n : Number.increment(n)) * HIGH * this.size
		}))
		return [...Array.take(others, place), this.cage, ...Array.drop(others, place)]
	}

	// How many heads are left under the heart.
	private under() {
		return Array.countBy(this.heads, head => head.y < this.cage.y)
	}

	// A larger one has its heart further down.
	override grow(by: number) {
		const place = Number.round(this.cage.y / HIGH / this.size, 0)
		this.size *= by
		this.heads = this.pile(
			pipe(TOP / HIGH / this.size, Number.subtract(0.5), Math.floor, Number.clamp({maximum: place, minimum: 0}))
		)
		this.sway()
	}

	override retime(seconds: number) {
		super.retime(seconds)
		this.until += seconds
	}

	protected sway() {
		this.heart = this.cage.y + (HIGH * this.size) / 2
	}

	override lose(part: number) {
		super.lose(part)
		this.heads = Array.filter(this.heads, head => head.part !== part)
		this.until = this.now + HANG
	}

	override move(dt: number, around: Around) {
		super.move(dt, around)
		const place = {y: 0}
		this.falling = this.now > this.until ? this.falling + 130 * dt : 0
		for (const head of this.heads) {
			head.y = Number.max(place.y, head.y - this.falling * dt)
			place.y += HIGH * this.size
		}
		if (Array.every(this.heads, (head, n) => head.y === n * HIGH * this.size)) this.falling = 0
	}

	// A friend who rides ahead takes one head from under the heart, while you still have time to aim for it.
	override helps(part: number, person: Rider) {
		const isUnder = Array.some(this.heads, head => head.part === part && head.y < this.cage.y)
		const isInTime = Number.between(this.s - person.s, {maximum: 180, minimum: 45})
		return isUnder && isInTime && MutableHashSet.size(this.lost) === 0
	}

	protected touch(rider: Rider, dt: number) {
		const deep = DEEP * this.size
		const ahead = this.s - rider.s
		if (!Number.between(ahead, {maximum: 58, minimum: -4})) return 'misses'
		if (ahead > deep) {
			// Once a head is out the heart draws you in from further, to where it comes down.
			const near = MutableHashSet.size(this.lost) > 0 ? FROM_FAR : FROM_NEAR
			const drop = this.cage.y - this.under() * HIGH * this.size
			if (rider.sure && !rider.hold && rider.air && Math.abs(this.above(rider) - drop) < near) {
				this.pull(rider, dt, drop)
			}
			return 'misses'
		}
		if (Math.abs(this.x - rider.x) > WIDE * this.size || rider.hurt < 0.35) return 'misses'
		const high = rider.y + 1.3 - this.y
		return pipe(
			this.heads,
			Array.findFirst(head => Number.between(high, {maximum: head.y + HIGH * this.size, minimum: head.y})),
			Option.match({
				onNone: Function.constant<Met>('misses'),
				onSome: head => (head === this.cage || !rider.sure ? goes(rider) : head.part)
			})
		)
	}

	protected stand(mood: Mood) {
		const beat = ((mood.time + this.n * 0.37) % 1.7) / 1.7
		const poses = Array.map(this.heads, (head, place) => {
			const jump = Math.sin(clamp((beat - place * 0.045) / 0.42, 0, 1) * Math.PI)
			// It lands softly.
			const squash = Math.sin(clamp((beat - 0.42 - place * 0.045) / 0.2, 0, 1) * Math.PI) * 0.1 - jump * 0.06
			const side = Math.sin(mood.time * 1.85 + place * 0.9 + mood.laugh) * 0.02 * Number.increment(place)
			return {
				bone: head.bone,
				pose: scaled(
					put(
						[side, head.y / this.clay() + TALL / 2 + jump * (0.1 + place * 0.035) - squash * TALL * (place + 0.5), 0],
						mood.yaw * (0.5 + place * 0.22) + Math.sin(mood.time * 0.9 + place * 2) * 0.12,
						-mood.nod * 0.4,
						-side * 0.9
					),
					1 + squash,
					1 - squash * 1.4
				)
			}
		})
		// A head that is gone is as small as nothing.
		const frames = Array.makeBy(5, bone =>
			pipe(
				poses,
				Array.findFirst(one => one.bone === bone),
				Option.match({onNone: Function.constant(GONE), onSome: one => one.pose})
			)
		)
		return [...frames, times(frames[TOTEM.cage] ?? GONE, scaled(put([0, 0, 0.18]), mood.beat))]
	}
}

export const totem: GiantKind = {
	body: BODY,
	giant: (n, stand, land) => new Totem(n, stand, {body: BODY, land}),
	id: VariantId.make('totem'),
	name: 'Totem'
}
