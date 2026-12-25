// A giant comes apart: every piece leaves the heart, takes some of your speed and tumbles down the hill.
import {Array, Function, Number, Option, pipe} from 'effect'

import type {Fling, Giant} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import type {Skin} from '#rig/figures.ts'
import {at, clamp, mix, smooth, times, turnedBy} from '#rig/space.ts'
import type {Frame, Turned, Vector} from '#rig/space.ts'

// A bone nobody moved.
const STILL: Frame = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
// Metres from its middle to its edge: so much is left of a chunk, and little more of a large giant's.
const CHUNK = 1.2
// And of its face.
const FACE = 4
// Seconds in which a chunk crumbles to that: all of it at once, in the slow motion after a hit.
const CRUMBLES = 0.05
// Seconds in which the face comes to your side.
const COMES = 0.8
// Where that is: metres ahead of you, to the side and up.
const BESIDE: Vector = [15, 5, 1]

export class Piece {
	s: number
	x: number
	y: number
	readonly turned: Turned
	age = 0
	readonly big: number
	// How hot it was so near the heart, 0 to 1.
	readonly hot: number

	private vs: number
	private vx: number
	private vy: number
	private readonly drag: number
	private readonly falls: number
	private readonly wait: number
	private spin: Vector
	// How much of it is left, and after how many seconds.
	private readonly left: number
	private readonly crumbles: number

	// `centre` and `big` are the piece's place and size in the clay.
	constructor(index: number, clay: Bit, giant: Giant, rider: Rider, part: number) {
		const size = giant.body.size * giant.size
		const pose = times(giant.frames[clay.bone] ?? STILL, giant.body.rest[clay.bone] ?? STILL)
		const place = at(pose, ...clay.centre)
		this.s = giant.s - place[2] * size
		this.x = giant.x + place[0] * size
		this.y = giant.foot - 0.5 + place[1] * size
		this.big = clay.big * size
		this.hot =
			1 -
			smooth(
				5 * giant.size,
				11 * giant.size,
				Math.hypot(giant.s - giant.front - this.s, this.x - giant.x - giant.aside, this.y - giant.y - giant.heart)
			)
		const isFace = part === 0 && clay.bone === giant.body.whole[0]
		// A part knocked out by itself stays as it is.
		const isSolid = part > 0 && Array.contains(giant.body.whole, clay.bone)
		const most = isFace ? FACE : CHUNK * Number.max(1, giant.size) ** 0.5
		this.left = isSolid ? 1 : Number.min(1, most / this.big)
		this.crumbles = isFace ? COMES : CRUMBLES
		const side = rider.x > this.x ? -1 : 1
		const way = isFace
			? this.past(rider)
			: giant.body.fling(clay.centre, {
					at: [(rider.x - giant.x) / size, Number.increment(rider.y - giant.foot) / size],
					bone: clay.bone,
					// The same on every phone.
					chance: nth => {
						const v = Math.sin(index * 91.7 + nth * 37.3 + giant.n) * 4375.5
						return v - Math.floor(v) - 0.5
					},
					part,
					side,
					size: giant.size,
					speed: rider.speed(),
					vs: rider.vs
				})
		this.turned = turnedBy(pose)
		const [vs, vx, vy] = way.by
		this.vs = vs
		this.vx = vx
		this.vy = vy
		this.spin = way.spin
		this.wait = way.wait
		this.falls = way.falls
		this.drag = way.drag
	}

	// Falling as fast as you it comes straight to your side, and then stays behind.
	private past(rider: Rider) {
		const [ahead, aside, up] = BESIDE
		return {
			by: [
				rider.vs + (rider.s + ahead - this.s) / COMES,
				rider.vx + (rider.x + aside - this.x) / COMES,
				rider.vy + (rider.y + up - this.y) / COMES
			],
			drag: 0,
			falls: rider.feel.gravity,
			spin: [-1.6, 0.9, -0.8],
			wait: 0
		} satisfies Fling
	}

	// Clay crumbles as the heart breaks, so nothing large hides what you do next. They shrink away at the end.
	size() {
		return mix(1, this.left, smooth(0, this.crumbles, this.age)) * (1 - clamp((this.age - 6.5) / 2, 0, 1))
	}

	private roll(dt: number, land: Ground) {
		const slope = (land.height(this.x, Number.increment(this.s)) - land.height(this.x, Number.decrement(this.s))) / 2
		const kept = Math.exp(-dt * 0.55)
		const round = 1 / Number.max(1.4, this.big * this.left)
		if (this.vy < -4) {
			this.vy *= -0.34
			this.vx *= 0.72
			this.vs *= 0.78
		} else {
			this.vy = Number.max(this.vy, 0)
		}
		this.vs = (this.vs - slope * 26 * dt) * kept
		this.vx *= kept
		this.spin = [-this.vs * round, 0, -this.vx * round]
	}

	// Those behind `seen` lie where they are.
	step(dt: number, land: Ground, seen: number) {
		this.age += dt
		if (this.age < this.wait || this.s < seen) return
		this.vy -= this.falls * dt
		if (this.drag > 0) {
			const kept = Math.exp(-dt * this.drag)
			this.vx *= kept
			this.vy *= kept
			this.vs *= kept ** 0.4
		}
		this.s += this.vs * dt
		this.x += this.vx * dt
		this.y += this.vy * dt
		const ground = land.height(this.x, this.s) + this.big * this.left * 0.55
		if (this.y < ground) {
			this.y = ground
			this.roll(dt, land)
		}
		const x = this.turned[0]
		const y = this.turned[1]
		const z = this.turned[2]
		const w = this.turned[3]
		const half = dt / 2
		const i = this.spin[0]
		const j = this.spin[1]
		const k = this.spin[2]
		const qx = x + half * (i * w + j * z - k * y)
		const qy = y + half * (j * w + k * x - i * z)
		const qz = z + half * (k * w + i * y - j * x)
		const qw = w - half * (i * x + j * y + k * z)
		const square = qx * qx + qy * qy + qz * qz + qw * qw
		const long = Math.sqrt(square)
		this.turned[0] = qx / long
		this.turned[1] = qy / long
		this.turned[2] = qz / long
		this.turned[3] = qw / long
	}
}

// Where the pieces of a figure are in the clay: four numbers and a bone each.
export type Clay = {readonly bones: Skin['bones']; readonly centres: Skin['centres']}

// One piece of it.
export type Bit = {readonly big: number; readonly bone: number; readonly centre: Vector}

export class Pieces {
	readonly giant: Giant
	// Seconds since its heart broke.
	age = 99
	// One for each piece of the clay, in its order, once it is off.
	readonly all: Option.Option<Piece>[]
	private readonly bits: readonly Bit[]

	constructor(giant: Giant, shape: Clay) {
		this.giant = giant
		this.bits = pipe(
			shape.centres,
			Array.chunksOf(4),
			Array.map((centre, index) => {
				const [x, y = 0, z = 0, big = 0] = centre
				return {big, bone: shape.bones[index] ?? 0, centre: [x, y, z]} satisfies Bit
			})
		)
		this.all = Array.map(this.bits, () => Option.none())
	}

	// That part of it comes off, or all that is left.
	free(rider: Rider, part: number) {
		if (part === 0) this.age = 0
		Array.forEach(this.bits, (bit, index) => {
			const frame = this.giant.frames[bit.bone] ?? STILL
			// What is gone already is drawn as nothing.
			if (Math.hypot(frame[3], frame[4], frame[5]) > 0 && (part === 0 || this.giant.partOf(bit.bone) === part)) {
				this.all[index] = Option.orElse(this.all[index] ?? Option.none(), () =>
					Option.some(new Piece(index, bit, this.giant, rider, part))
				)
			}
		})
	}

	// Whether its heart is broken, not only a part of it.
	isBurst() {
		return this.age < 99
	}

	step(dt: number, land: Ground, seen: number) {
		this.age += dt
		for (const piece of this.all) {
			Option.map(piece, loose => {
				loose.step(dt, land, seen)
			})
		}
	}

	isGone() {
		return Array.every(this.all, Option.match({onNone: Function.constTrue, onSome: piece => piece.age > 9}))
	}
}
