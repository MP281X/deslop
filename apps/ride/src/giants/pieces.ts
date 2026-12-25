// A giant comes apart: every piece leaves the heart, takes some of your speed and tumbles down the hill.
import {Array, Function, Number, Option, pipe} from 'effect'

import type {Giant} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import type {Shape} from '#rig/figures.ts'
import {at, clamp, smooth, times, turnedBy} from '#rig/space.ts'
import type {Frame, Turned, Vector} from '#rig/space.ts'

// Today's giant falls apart as it was in the clay: its pieces hang on no bone.
const NONE = -1
// A bone nobody moved.
const STILL: Frame = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

export class Piece {
	s: number
	x: number
	y: number
	turned: Turned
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

	// `centre` and `big` are the piece's place and size in the clay.
	constructor(index: number, clay: Bit, giant: Giant, rider: Rider, part: number) {
		const size = giant.body.size * giant.size
		const pose = times(giant.frames[clay.bone] ?? STILL, giant.body.rest[clay.bone] ?? STILL)
		const place = at(pose, ...clay.centre)
		this.s = giant.s - place[2] * size
		this.x = giant.x + place[0] * size
		this.y = giant.y - 0.5 + place[1] * size
		this.big = clay.big * size
		this.hot =
			1 -
			smooth(
				5,
				11,
				Math.hypot(giant.s - giant.front - this.s, this.x - giant.x - giant.aside, this.y - giant.y - giant.heart)
			)
		const way = giant.body.fling(clay.centre, {
			at: [(rider.x - giant.x) / size, Number.increment(rider.y - giant.y) / size],
			bone: clay.bone,
			// The same on every phone.
			chance: nth => {
				const v = Math.sin(index * 91.7 + nth * 37.3 + giant.n) * 4375.5
				return v - Math.floor(v) - 0.5
			},
			part,
			side: rider.x > this.x ? -1 : 1,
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

	// They shrink away at the end.
	size() {
		return 1 - clamp((this.age - 6.5) / 2, 0, 1)
	}

	private roll(dt: number, land: Ground) {
		const slope = (land.height(this.x, Number.increment(this.s)) - land.height(this.x, Number.decrement(this.s))) / 2
		const kept = Math.exp(-dt * 0.55)
		const round = 1 / Number.max(1.4, this.big)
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

	step(dt: number, land: Ground) {
		this.age += dt
		if (this.age < this.wait) return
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
		const ground = land.height(this.x, this.s) + this.big * 0.55
		if (this.y < ground) {
			this.y = ground
			this.roll(dt, land)
		}
		const [x, y, z, w] = this.turned
		const half = dt / 2
		const [i, j, k] = this.spin
		const qx = x + half * (i * w + j * z - k * y)
		const qy = y + half * (j * w + k * x - i * z)
		const qz = z + half * (k * w + i * y - j * x)
		const qw = w - half * (i * x + j * y + k * z)
		const long = Math.hypot(qx, qy, qz, qw)
		this.turned = [qx / long, qy / long, qz / long, qw / long]
	}
}

// Where the pieces of a figure are in the clay: four numbers and a bone each.
type Clay = {readonly bones: Shape['bones']; readonly centres: Shape['centres']}

// One piece of it.
type Bit = {readonly big: number; readonly bone: number; readonly centre: Vector}

export class Pieces {
	readonly giant: Giant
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
				return {big, bone: shape.bones[index] ?? NONE, centre: [x, y, z]} satisfies Bit
			})
		)
		this.all = Array.map(this.bits, () => Option.none())
	}

	// That part of it comes off, or all that is left.
	free(rider: Rider, part: number) {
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

	step(dt: number, land: Ground) {
		for (const piece of this.all) {
			Option.map(piece, loose => {
				loose.step(dt, land)
			})
		}
	}

	isGone() {
		return Array.every(this.all, Option.match({onNone: Function.constTrue, onSome: piece => piece.age > 9}))
	}
}
