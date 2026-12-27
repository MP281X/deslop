// Metres, y up, z ahead. A frame is a place and three axes, which may be longer or shorter than one.
import {Number, Tuple} from 'effect'

import type {Vec3} from '#rules/math.ts'

const Z: Vec3 = [0, 0, 1]
export const X: Vec3 = [1, 0, 0]
export const HERE: Vec3 = [0, 0, 0]

export type Frame = {readonly p: Vec3; readonly x: Vec3; readonly y: Vec3; readonly z: Vec3}

export function plus(a: Vec3, b: Vec3, by = 1) {
	return Tuple.make(a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by)
}

export function minus(a: Vec3, b: Vec3) {
	return plus(a, b, -1)
}

export function times(a: Vec3, by: number) {
	return Tuple.make(a[0] * by, a[1] * by, a[2] * by)
}

export function mix(a: Vec3, b: Vec3, share: number) {
	return plus(a, minus(b, a), share)
}

export function dot(a: Vec3, b: Vec3) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function cross(a: Vec3, b: Vec3) {
	return Tuple.make(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
}

export function unit(a: Vec3) {
	const long = Math.hypot(a[0], a[1], a[2])
	return times(a, 1 / (long === 0 ? 1 : long))
}

// Its y runs along `along`, its x stays near `hint`.
export function basis(p: Vec3, along: Vec3, hint = X) {
	const y = unit(along)
	const z = unit(cross(Math.abs(dot(y, hint)) > 0.992 ? Z : hint, y))
	return {p, x: cross(y, z), y, z} satisfies Frame
}

export function angles(p: Vec3, yaw = 0, pitch = 0, roll = 0) {
	const a = Math.cos(yaw)
	const b = Math.sin(yaw)
	const c = Math.cos(pitch)
	const d = Math.sin(pitch)
	const e = Math.cos(roll)
	const f = Math.sin(roll)
	return {
		p,
		x: [a * e + b * d * f, c * f, -b * e + a * d * f],
		y: [-a * f + b * d * e, c * e, b * f + a * d * e],
		z: [b * c, -d, a * c]
	} satisfies Frame
}

export function within(frame: Frame, x = 0, y = 0, z = 0) {
	return plus(plus(plus(frame.p, frame.x, x), frame.y, y), frame.z, z)
}

// Where a knee or an elbow goes between two ends, bent toward `pole`.
export function bent(from: Vec3, to: Vec3, pole: Vec3, bones: readonly [upper: number, lower: number]) {
	const way = minus(to, from)
	const u = unit(way)
	const far = Number.clamp(Math.hypot(way[0], way[1], way[2]), {
		maximum: bones[0] + bones[1] - 0.0002,
		minimum: Math.abs(bones[0] - bones[1]) + 0.001
	})
	const along = (far * far + bones[0] * bones[0] - bones[1] * bones[1]) / (2 * far)
	const aside = Math.sqrt(Number.max(0, bones[0] * bones[0] - along * along))
	return plus(plus(from, u, along), unit(minus(pole, times(u, dot(u, pole)))), aside)
}
