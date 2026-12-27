// Metres, y up, z ahead. A frame is a place and three axes, which may be longer or shorter than one.
import {Array, Number, Option, Tuple, pipe} from 'effect'

import {clamp, lerp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export const X: Vec3 = [1, 0, 0]
export const Y: Vec3 = [0, 1, 0]
export const Z: Vec3 = [0, 0, 1]
export const HERE: Vec3 = [0, 0, 0]
export const TAU = Math.PI * 2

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

export function fraction(value: number) {
	return value - Math.floor(value)
}

export function at(p: Vec3) {
	return {p, x: X, y: Y, z: Z} satisfies Frame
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

// A smooth way through drawn keys: the first number of each is its time, `read` says which other one is asked.
export function curve<K extends readonly [number, ...(readonly number[])]>(
	time: number,
	keys: Array.NonEmptyReadonlyArray<K>,
	read: (key: K) => number
) {
	const last = Array.lastNonEmpty(keys)
	return pipe(
		keys,
		Array.drop(1),
		Array.findFirstIndex(key => time <= key[0]),
		Option.filter(() => time > Array.headNonEmpty(keys)[0]),
		Option.match({
			onNone: () => read(time > last[0] ? last : Array.headNonEmpty(keys)),
			onSome: index => {
				const from = keys[index] ?? last
				const to = keys[Number.increment(index)] ?? last
				const before = keys[Number.max(0, Number.decrement(index))] ?? last
				const after = keys[index + 2] ?? last
				const lasts = to[0] - from[0]
				const v = (time - from[0]) / lasts
				const u = 1 - v
				const low = read(from)
				const high = read(to)
				const leaves = (high - read(before)) / (to[0] - before[0])
				const arrives = (read(after) - low) / (after[0] - from[0])
				return lerp(low, high, soft(clamp(v))) + v * u * lasts * (leaves * u - arrives * v)
			}
		})
	)
}
