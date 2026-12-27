// The parts a cloak is woven from: its knots, the threads between them, and the limbs that push it off the body.
import {Array, Number} from 'effect'

import {add, sub, unit} from './frames.ts'

import type {Vec3} from '#rules/math.ts'

// Four tails of two columns each; the first row hangs from the shoulders.
export const COLUMNS = 8
export const ROWS = 7
export const STEP = 1 / 60
// Metres of a push that become speed: the cloth is laid beside a limb, not kicked away by it.
const KICK = 0.9 * STEP

export class Knot {
	readonly column: number
	// How far down, and how far to the left: from 0 to 1, and from -1 to 1.
	readonly down: number
	readonly row: number
	readonly side: number
	readonly tail: number
	nx = 0
	ny = 0
	nz = 0
	// Where this step began, so that what it moved becomes its speed.
	ox = 0
	oy = 0
	oz = 0
	vx = 0
	vy = 0
	vz = 0
	x = 0
	y = 0
	z = 0

	constructor(row: number, column: number) {
		this.row = row
		this.column = column
		this.down = row / Number.decrement(ROWS)
		this.side = Number.decrement((2 * column) / Number.decrement(COLUMNS))
		this.tail = Math.floor(column / 2)
	}

	// Moves it, and tells its speed about a share of that.
	nudge(way: Vec3, by: number, spared: number) {
		this.x += way[0] * by
		this.y += way[1] * by
		this.z += way[2] * by
		this.ox += way[0] * by * spared
		this.oy += way[1] * by * spared
		this.oz += way[2] * by * spared
	}

	put(at: Vec3) {
		this.x = at[0]
		this.y = at[1]
		this.z = at[2]
	}
}

export class Thread {
	readonly from: Knot
	readonly to: Knot
	private readonly longest: number
	private readonly shortest: number
	// How much of a pull the first end takes, and how stiffly it keeps from getting shorter.
	private readonly share: number
	private readonly stiff: number

	constructor(ends: readonly [Knot, Knot], long: {readonly longest: number; readonly shortest: number}, stiff: number) {
		this.from = ends[0]
		this.to = ends[1]
		this.longest = long.longest
		this.shortest = long.shortest
		this.stiff = stiff
		const free = this.to.row === 0 ? 1 : 0.5
		this.share = this.from.row === 0 ? 0 : free
	}

	pull() {
		const dx = this.to.x - this.from.x
		const dy = this.to.y - this.from.y
		const dz = this.to.z - this.from.z
		const square = dx * dx + dy * dy + dz * dz
		if (square > this.longest * this.longest) {
			const far = Math.sqrt(square)
			this.close(dx, dy, dz, (far - this.longest) / far)
			return
		}
		if (square >= this.shortest * this.shortest) return
		const near = Number.max(0.000001, Math.sqrt(square))
		this.close(dx, dy, dz, ((near - this.shortest) / near) * this.stiff)
	}

	private close(dx: number, dy: number, dz: number, by: number) {
		const own = by * this.share
		const other = by * (1 - this.share)
		this.from.x += dx * own
		this.from.y += dy * own
		this.from.z += dz * own
		this.to.x -= dx * other
		this.to.y -= dy * other
		this.to.z -= dz * other
	}
}

// Where the cloth is asked whether it touches the body: a knot, the middle of a thread or of a square.
export class Spot {
	readonly corners: readonly [Knot, Knot, Knot, Knot]
	readonly free: readonly Knot[]
	readonly row: number

	constructor(corners: readonly [Knot, Knot, Knot, Knot]) {
		this.corners = corners
		this.free = Array.filter(Array.dedupe(corners), knot => knot.row > 0)
		this.row = Number.max(corners[0].row, Number.max(corners[1].row, corners[3].row))
	}
}

// Asked for every spot of the cloth and every limb: no detour through a library here.
function isWithin(value: number, low: number, high: number) {
	if (value < low) return false
	return value <= high
}

export type Bone = {
	// The ways on whose side of the limb the cloth belongs: back, up and to the left.
	readonly back: number
	// How deep the cloth may have sunk in and still be brought back out.
	readonly deep: number
	readonly from: Vec3
	readonly left: number
	readonly radius: number
	readonly to: Vec3
	readonly up: number
	readonly wide: number
}

// A limb that is solid only towards the cloak, as wide as it needs to be there.
export class Limb {
	private readonly along: Vec3
	private readonly bone: Bone
	// Which rows of the cloth it can touch at all: most never do.
	private isNear: readonly boolean[] = []
	private readonly out: Vec3
	private readonly side: Vec3
	private readonly square: number

	constructor(bone: Bone, yaw: number) {
		const sin = Math.sin(yaw)
		const cos = Math.cos(yaw)
		this.bone = bone
		this.along = sub(bone.to, bone.from)
		const size = this.along[0] * this.along[0] + this.along[1] * this.along[1] + this.along[2] * this.along[2]
		this.square = size === 0 ? 0.000001 : size
		const way = [-sin * bone.back + cos * bone.left, bone.up, -cos * bone.back - sin * bone.left] satisfies Vec3
		const part = (way[0] * this.along[0] + way[1] * this.along[1] + way[2] * this.along[2]) / this.square
		this.out = unit(add(way, this.along, -part))
		const inverse = 1 / Math.sqrt(this.square)
		this.side = [
			(this.along[1] * this.out[2] - this.along[2] * this.out[1]) * inverse,
			(this.along[2] * this.out[0] - this.along[0] * this.out[2]) * inverse,
			(this.along[0] * this.out[1] - this.along[1] * this.out[0]) * inverse
		]
	}

	look(rows: readonly (readonly Knot[])[]) {
		const isTouched = Array.map(rows, (row, index) => index > 0 && Array.some(row, knot => this.reaches(knot)))
		this.isNear = Array.map(
			isTouched,
			(isHere, index) => isHere || (index > 0 && (isTouched[Number.decrement(index)] ?? false))
		)
	}

	private reaches(knot: Knot) {
		const from: Vec3 = this.bone.from
		const dx = knot.x - from[0]
		const dy = knot.y - from[1]
		const dz = knot.z - from[2]
		if (
			!isWithin(dx * this.out[0] + dy * this.out[1] + dz * this.out[2], -this.bone.deep - 0.05, this.bone.radius + 0.05)
		) {
			return false
		}
		const share = (dx * this.along[0] + dy * this.along[1] + dz * this.along[2]) / this.square
		const past = 0.06 + 0.05 / Math.sqrt(this.square)
		return isWithin(share, -past, 1 + past)
	}

	press(rows: readonly (readonly Spot[])[], most: number) {
		for (const spots of rows) {
			if (this.isNear[spots[0]?.row ?? 0] === true) {
				for (const spot of spots) this.pressOne(spot, most)
			}
		}
	}

	private pressOne(spot: Spot, most: number) {
		const from: Vec3 = this.bone.from
		const radius: number = this.bone.radius
		const one = spot.corners[0]
		const two = spot.corners[1]
		const three = spot.corners[2]
		const four = spot.corners[3]
		const dx = (one.x + two.x + three.x + four.x) * 0.25 - from[0]
		const dy = (one.y + two.y + three.y + four.y) * 0.25 - from[1]
		const dz = (one.z + two.z + three.z + four.z) * 0.25 - from[2]
		const height = dx * this.out[0] + dy * this.out[1] + dz * this.out[2]
		if (!isWithin(height, -this.bone.deep, radius)) return
		const aside = (dx * this.side[0] + dy * this.side[1] + dz * this.side[2]) / (radius * this.bone.wide)
		if (!isWithin(aside, -1, 1)) return
		if (!isWithin((dx * this.along[0] + dy * this.along[1] + dz * this.along[2]) / this.square, -0.05, 1.06)) return
		const need = radius * Math.sqrt(1 - aside * aside) - height
		if (need <= 0) return
		const by = need < most ? need : most
		const spared = by > KICK ? 1 - KICK / by : 0
		for (const knot of spot.free) knot.nudge(this.out, by, spared)
	}
}
