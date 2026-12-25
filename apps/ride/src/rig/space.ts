import {Number} from 'effect'

// Small vector and frame arithmetic. A frame is twelve numbers: x axis, y axis, z axis, origin.
export type Vector = readonly [x: number, y: number, z: number]
export type Frame = readonly [
	xx: number,
	xy: number,
	xz: number,
	yx: number,
	yy: number,
	yz: number,
	zx: number,
	zy: number,
	zz: number,
	ox: number,
	oy: number,
	oz: number
]

// Between 0 and 1, by chance but always the same for the same number.
export function hash(n: number) {
	const s = Math.sin(n * 127.1 + 311.7) * 43_758.5453
	return s - Math.floor(s)
}

export function clamp(value: number, low: number, high: number) {
	return value > low ? Number.min(high, value) : low
}
// How long an arrow is. Math.hypot takes far longer and leaves its numbers to be cleaned up.
export function length(x: number, y: number, z = 0) {
	const square = x * x + y * y + z * z
	return Math.sqrt(square)
}
export function mix(from: number, to: number, share: number) {
	return from + (to - from) * share
}
export function smooth(from: number, to: number, value: number) {
	const t = clamp((value - from) / (to - from), 0, 1)
	return t * t * (3 - 2 * t)
}

export function add(a: Vector, b: Vector, k = 1): Vector {
	return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
}
export function sub(a: Vector, b: Vector): Vector {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
export function scale(a: Vector, k: number): Vector {
	return [a[0] * k, a[1] * k, a[2] * k]
}
export function dot(a: Vector, b: Vector) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
export function cross(a: Vector, b: Vector): Vector {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
export function normal(a: Vector): Vector {
	const l = Number.max(length(a[0], a[1], a[2]), 1e-12)
	return [a[0] / l, a[1] / l, a[2] / l]
}
function framed(x: Vector, y: Vector, z: Vector, origin: Vector) {
	return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2], origin[0], origin[1], origin[2]] satisfies Frame
}
// y points along `up`, x as near to `front` as it can
export function frame(origin: Vector, up: Vector, front: Vector): Frame {
	const y = normal(up)
	const z = normal(cross(front, y))
	return framed(cross(y, z), y, z, origin)
}
export function at(f: Frame, x: number, y: number, z: number): Vector {
	return [
		f[0] * x + f[3] * y + f[6] * z + f[9],
		f[1] * x + f[4] * y + f[7] * z + f[10],
		f[2] * x + f[5] * y + f[8] * z + f[11]
	]
}
export function turn(f: Frame, x: number, y: number, z: number): Vector {
	return [f[0] * x + f[3] * y + f[6] * z, f[1] * x + f[4] * y + f[7] * z, f[2] * x + f[5] * y + f[8] * z]
}
// Larger along its own axes.
export function scaled(f: Frame, x: number, y = x, z = x): Frame {
	return [f[0] * x, f[1] * x, f[2] * x, f[3] * y, f[4] * y, f[5] * y, f[6] * z, f[7] * z, f[8] * z, f[9], f[10], f[11]]
}
// A bone from here to there, as long as it must be; it was `rest` long in the clay.
export function strut(from: Vector, to: Vector, rest: number): Frame {
	const along = sub(to, from)
	return scaled(frame(from, along, [1, 0, 0]), 1, Math.hypot(...along) / rest, 1)
}
export function times(a: Frame, b: Frame): Frame {
	return framed(
		turn(a, b[0], b[1], b[2]),
		turn(a, b[3], b[4], b[5]),
		turn(a, b[6], b[7], b[8]),
		at(a, b[9], b[10], b[11])
	)
}
// The same frame with everything in it so much larger.
export function grown(f: Frame, by: number): Frame {
	return [
		f[0] * by,
		f[1] * by,
		f[2] * by,
		f[3] * by,
		f[4] * by,
		f[5] * by,
		f[6] * by,
		f[7] * by,
		f[8] * by,
		f[9],
		f[10],
		f[11]
	]
}
// Frames only turn and move, so the way back is the transpose.
export function back(f: Frame): Frame {
	return [
		f[0],
		f[3],
		f[6],
		f[1],
		f[4],
		f[7],
		f[2],
		f[5],
		f[8],
		-(f[0] * f[9] + f[1] * f[10] + f[2] * f[11]),
		-(f[3] * f[9] + f[4] * f[10] + f[5] * f[11]),
		-(f[6] * f[9] + f[7] * f[10] + f[8] * f[11])
	]
}
// Yaw about y, pitch about x, roll about z.
export function spin(yaw: number, pitch: number, roll: number): Frame {
	const cy = Math.cos(yaw)
	const sy = Math.sin(yaw)
	const cp = Math.cos(pitch)
	const sp = Math.sin(pitch)
	const cr = Math.cos(roll)
	const sr = Math.sin(roll)
	return [
		cy * cr + sy * sp * sr,
		cp * sr,
		-sy * cr + cy * sp * sr,
		-cy * sr + sy * sp * cr,
		cp * cr,
		sy * sr + cy * sp * cr,
		sy * cp,
		-sp,
		cy * cp,
		0,
		0,
		0
	]
}
// Moved there and turned.
export function put(origin: Vector, yaw = 0, pitch = 0, roll = 0): Frame {
	const f = spin(yaw, pitch, roll)
	return [f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], ...origin]
}

// How something is turned, as a quaternion.
export type Turned = [x: number, y: number, z: number, w: number]

// How a frame turns, without what it makes larger.
export function turnedBy(f: Frame) {
	const [a, b, c] = normal([f[0], f[1], f[2]])
	const [d, e, g] = normal([f[3], f[4], f[5]])
	const [h, i, j] = cross([a, b, c], [d, e, g])
	return [
		(Math.sqrt(Number.max(0, 1 + a - e - j)) / 2) * (g < i ? -1 : 1),
		(Math.sqrt(Number.max(0, 1 - a + e - j)) / 2) * (h < c ? -1 : 1),
		(Math.sqrt(Number.max(0, 1 - a - e + j)) / 2) * (b < d ? -1 : 1),
		Math.sqrt(Number.max(0, 1 + a + e + j)) / 2
	] satisfies Turned
}
