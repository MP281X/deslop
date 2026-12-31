// Vectors and quaternions that write themselves, so a step of the fight allocates nothing. Their numbers lie side by side
// in one array: as fields, each is an object of its own to the engine, and a step of the fight takes 1.6 times as long.
import {exactAcos, exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp} from './math.ts'
import type {Tape} from './tape.ts'

export class Numbers {
	// Halves, so that the engine lays them out for fractions from the start.
	protected readonly all: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5]

	get x() {
		return this.all[0]
	}

	set x(value: number) {
		this.all[0] = value
	}

	get y() {
		return this.all[1]
	}

	set y(value: number) {
		this.all[1] = value
	}

	get z() {
		return this.all[2]
	}

	set z(value: number) {
		this.all[2] = value
	}
}

export class Vec extends Numbers {
	constructor(x = 0, y = 0, z = 0) {
		super()
		this.x = x
		this.y = y
		this.z = z
	}

	put(x: number, y: number, z: number) {
		this.x = x
		this.y = y
		this.z = z
		return this
	}

	set(from: Vec) {
		this.x = from.x
		this.y = from.y
		this.z = from.z
		return this
	}

	add(from: Vec, share = 1) {
		this.x += from.x * share
		this.y += from.y * share
		this.z += from.z * share
		return this
	}

	sum(from: Vec, other: Vec, share = 1) {
		this.x = from.x + other.x * share
		this.y = from.y + other.y * share
		this.z = from.z + other.z * share
		return this
	}

	difference(from: Vec, other: Vec) {
		this.x = from.x - other.x
		this.y = from.y - other.y
		this.z = from.z - other.z
		return this
	}

	scale(share: number) {
		this.x *= share
		this.y *= share
		this.z *= share
		return this
	}

	scaled(from: Vec, share: number) {
		this.x = from.x * share
		this.y = from.y * share
		this.z = from.z * share
		return this
	}

	between(from: Vec, to: Vec, share: number) {
		this.x = from.x + (to.x - from.x) * share
		this.y = from.y + (to.y - from.y) * share
		this.z = from.z + (to.z - from.z) * share
		return this
	}

	cross(from: Vec, other: Vec) {
		return this.put(
			from.y * other.z - from.z * other.y,
			from.z * other.x - from.x * other.z,
			from.x * other.y - from.y * other.x
		)
	}

	keep(tape: Tape) {
		this.put(tape.num(this.x), tape.num(this.y), tape.num(this.z))
	}

	dot(other: Vec) {
		return this.x * other.x + this.y * other.y + this.z * other.z
	}

	length() {
		return exactHypot(this.x, this.y, this.z)
	}

	distance(other: Vec) {
		return exactHypot(this.x - other.x, this.y - other.y, this.z - other.z)
	}

	unit() {
		const length = this.length()
		return this.scale(1 / (length === 0 ? 1 : length))
	}

	turn(by: Quat) {
		return this.turned(by, this)
	}

	turned(by: Quat, from: Vec) {
		const tx = 2 * (by.y * from.z - by.z * from.y)
		const ty = 2 * (by.z * from.x - by.x * from.z)
		const tz = 2 * (by.x * from.y - by.y * from.x)
		return this.put(
			from.x + by.w * tx + by.y * tz - by.z * ty,
			from.y + by.w * ty + by.z * tx - by.x * tz,
			from.z + by.w * tz + by.x * ty - by.y * tx
		)
	}

	// Seen from inside what the quaternion turns.
	unturned(by: Quat, from: Vec) {
		const x = -by.x
		const y = -by.y
		const z = -by.z
		const tx = 2 * (y * from.z - z * from.y)
		const ty = 2 * (z * from.x - x * from.z)
		const tz = 2 * (x * from.y - y * from.x)
		return this.put(
			from.x + by.w * tx + y * tz - z * ty,
			from.y + by.w * ty + z * tx - x * tz,
			from.z + by.w * tz + x * ty - y * tx
		)
	}

	// Round a unit axis.
	spin(axis: Vec, angle: number) {
		const c = exactCos(angle)
		const s = exactSin(angle)
		const along = axis.dot(this) * (1 - c)
		return this.put(
			this.x * c + (axis.y * this.z - axis.z * this.y) * s + axis.x * along,
			this.y * c + (axis.z * this.x - axis.x * this.z) * s + axis.y * along,
			this.z * c + (axis.x * this.y - axis.y * this.x) * s + axis.z * along
		)
	}

	// The rotation vector of a quaternion.
	log(from: Quat) {
		const side = from.w < 0 ? -1 : 1
		const length = exactHypot(from.x, from.y, from.z)
		const share = length < 1e-6 ? 2 * side : ((2 * exactAtan2(length, from.w * side)) / length) * side
		return this.put(from.x * share, from.y * share, from.z * share)
	}
}

export const FRONT = new Vec(0, 0, 1)
export const UP = new Vec(0, 1, 0)
const side = new Vec()
const ahead = new Vec()

export class Quat extends Numbers {
	constructor() {
		super()
		this.put(0, 0, 0, 1)
	}

	get w() {
		return this.all[3]
	}

	set w(value: number) {
		this.all[3] = value
	}

	put(x: number, y: number, z: number, w: number) {
		this.x = x
		this.y = y
		this.z = z
		this.w = w
		return this
	}

	set(from: Quat) {
		return this.put(from.x, from.y, from.z, from.w)
	}

	keep(tape: Tape) {
		this.put(tape.num(this.x), tape.num(this.y), tape.num(this.z), tape.num(this.w))
	}

	product(from: Quat, other: Quat) {
		return this.put(
			from.w * other.x + from.x * other.w + from.y * other.z - from.z * other.y,
			from.w * other.y - from.x * other.z + from.y * other.w + from.z * other.x,
			from.w * other.z + from.x * other.y - from.y * other.x + from.z * other.w,
			from.w * other.w - from.x * other.x - from.y * other.y - from.z * other.z
		)
	}

	inverse(from: Quat) {
		return this.put(-from.x, -from.y, -from.z, from.w)
	}

	unit() {
		const share = 1 / exactHypot(this.x, this.y, this.z, this.w)
		return this.put(this.x * share, this.y * share, this.z * share, this.w * share)
	}

	exp(from: Vec) {
		const angle = from.length()
		const share = angle < 1e-6 ? 0.5 : exactSin(angle / 2) / angle
		return this.put(from.x * share, from.y * share, from.z * share, exactCos(angle / 2))
	}

	// Yaw to the left, pitch with the nose down, roll to the right.
	euler(yaw: number, pitch: number, roll: number) {
		const a = exactSin(yaw / 2)
		const ca = exactCos(yaw / 2)
		const b = exactSin(pitch / 2)
		const cb = exactCos(pitch / 2)
		const c = exactSin(roll / 2)
		const cc = exactCos(roll / 2)
		const x = ca * b
		const y = a * cb
		const z = -a * b
		const w = ca * cb
		return this.put(x * cc + y * c, y * cc - x * c, z * cc + w * c, w * cc - z * c)
	}

	// From its three axes.
	basis(right: Vec, up: Vec, front: Vec) {
		const trace = right.x + up.y + front.z
		if (trace > 0) {
			const s = Math.sqrt(1 + trace) * 2
			this.put((up.z - front.y) / s, (front.x - right.z) / s, (right.y - up.x) / s, s / 4)
		} else if (right.x > up.y && right.x > front.z) {
			const s = Math.sqrt(1 + right.x - up.y - front.z) * 2
			this.put(s / 4, (up.x + right.y) / s, (front.x + right.z) / s, (up.z - front.y) / s)
		} else if (up.y > front.z) {
			const s = Math.sqrt(1 + up.y - right.x - front.z) * 2
			this.put((up.x + right.y) / s, s / 4, (front.y + up.z) / s, (front.x - right.z) / s)
		} else {
			const s = Math.sqrt(1 + front.z - right.x - up.y) * 2
			this.put((front.x + right.z) / s, (front.y + up.z) / s, s / 4, (right.y - up.x) / s)
		}
		return this.unit()
	}

	// From the axis up and a hint of where the front is.
	frame(up: Vec, hint: Vec) {
		side.cross(up, hint).unit()
		return this.basis(side, up, ahead.cross(side, up))
	}

	// A bone from its own direction and the axis its joint turns on.
	limb(up: Vec, right: Vec) {
		ahead.cross(right, up).unit()
		return this.basis(side.cross(up, ahead), up, ahead)
	}

	blend(from: Quat, to: Quat, share: number) {
		const sign = from.x * to.x + from.y * to.y + from.z * to.z + from.w * to.w < 0 ? -1 : 1
		const rest = 1 - share
		return this.put(
			from.x * rest + to.x * sign * share,
			from.y * rest + to.y * sign * share,
			from.z * rest + to.z * sign * share,
			from.w * rest + to.w * sign * share
		).unit()
	}

	angle(other: Quat) {
		return (
			2 * exactAcos(clamp(Math.abs(this.x * other.x + this.y * other.y + this.z * other.z + this.w * other.w), 0, 1))
		)
	}
}

// Where two segments come nearest: how far apart, and how far along each.
export class Nearest {
	along = 0
	other = 0

	between(a: Vec, b: Vec, c: Vec, d: Vec) {
		const dx = b.x - a.x
		const dy = b.y - a.y
		const dz = b.z - a.z
		const ex = d.x - c.x
		const ey = d.y - c.y
		const ez = d.z - c.z
		const rx = a.x - c.x
		const ry = a.y - c.y
		const rz = a.z - c.z
		const aa = dx * dx + dy * dy + dz * dz
		const ee = ex * ex + ey * ey + ez * ez
		const f = ex * rx + ey * ry + ez * rz
		const ar = dx * rx + dy * ry + dz * rz
		const ae = dx * ex + dy * ey + dz * ez
		const area = aa * ee - ae * ae
		this.along = area > 1e-9 ? clamp((ae * f - ar * ee) / area) : 0
		this.other = ee > 1e-9 ? (ae * this.along + f) / ee : 0
		if (this.other < 0) {
			this.other = 0
			this.along = clamp(-ar / aa)
		} else if (this.other > 1) {
			this.other = 1
			this.along = clamp((ae - ar) / aa)
		}
		return exactHypot(
			rx + dx * this.along - ex * this.other,
			ry + dy * this.along - ey * this.other,
			rz + dz * this.along - ez * this.other
		)
	}
}

// As it survives a round trip through a Float32 vertex buffer.
export function roundPoint(point: Vec) {
	return point.put(Math.fround(point.x), Math.fround(point.y), Math.fround(point.z))
}
