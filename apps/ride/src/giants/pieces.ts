// A giant comes apart: every piece leaves the heart, takes some of your speed and tumbles down the hill.
import {Array, Number, pipe} from 'effect'

import type {Giant} from './giant.ts'

import type {Rider} from '#game/rider.ts'
import type {Ground} from '#land/ground.ts'
import {clamp, normal, smooth, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// How a piece is turned, as a quaternion.
export type Turned = readonly [x: number, y: number, z: number, w: number]

// A number of chance for each piece, -0.5 to 0.5, the same on every phone.
function chance(piece: number, n: number, giant: number) {
	const v = Math.sin(piece * 91.7 + n * 37.3 + giant) * 4375.5
	return v - Math.floor(v) - 0.5
}

export class Piece {
	public s: number
	public x: number
	public y: number
	public turned: Turned = [0, 0, 0, 1]
	public readonly big: number
	// How hot it was so near the heart, 0 to 1.
	public readonly hot: number

	private vs: number
	private vx: number
	private vy: number
	private readonly wait: number
	private spin: Vector

	// `centre` and `big` are the piece's place and size in the clay.
	public constructor(index: number, centre: Vector, big: number, giant: Giant, rider: Rider) {
		const away = sub(centre, [
			clamp((rider.x - giant.x) / giant.body.size, -0.2, 0.2),
			clamp(Number.increment(rider.y - giant.y) / giant.body.size, 0.75, 1.2),
			0.4
		])
		const long = Math.hypot(...away)
		const out = normal([away[0], away[1], away[2] * 0.6])
		const force = (40 * clamp(rider.speed() / 58, 0.8, 1.5)) / (0.6 + long)
		this.s = giant.s - centre[2] * giant.body.size
		this.x = giant.x + centre[0] * giant.body.size
		this.y = giant.y - 0.5 + centre[1] * giant.body.size
		this.vs = rider.vs * (0.16 + 0.24 / (0.7 + long)) - out[2] * force * 0.4 + chance(index, 1, giant.n) * 9
		this.vx = out[0] * force + chance(index, 2, giant.n) * 9
		this.vy = out[1] * force * 0.8 + 15 + chance(index, 3, giant.n) * 12
		this.spin = [chance(index, 4, giant.n) * 5 - 2, chance(index, 5, giant.n) * 4, chance(index, 6, giant.n) * 5]
		this.big = big * giant.body.size
		this.wait = Number.max(0, long - 0.25) * 0.16
		this.hot = 1 - smooth(0.2, 0.42, Math.hypot(centre[0], centre[1] - 0.98, centre[2] - 0.4))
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

	public step(dt: number, age: number, land: Ground) {
		if (age < this.wait) return
		this.vy -= 30 * dt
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

export class Pieces {
	public readonly giant: Giant
	public readonly all: readonly Piece[]
	public age = 0

	// Centres: four numbers a piece, its place and its size.
	public constructor(giant: Giant, centres: readonly number[], rider: Rider) {
		this.giant = giant
		this.all = pipe(
			centres,
			Array.chunksOf(4),
			Array.map((centre, index) => {
				const [x, y = 0, z = 0, big = 0] = centre
				return new Piece(index, [x, y, z], big, giant, rider)
			})
		)
	}

	// They shrink away at the end.
	public size() {
		return 1 - clamp((this.age - 6.5) / 2, 0, 1)
	}

	public step(dt: number, land: Ground) {
		this.age += dt
		for (const piece of this.all) piece.step(dt, this.age, land)
	}
}
