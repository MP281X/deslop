import {Array} from 'effect'

export type Two = readonly [number, number]
export type Vec3 = readonly [number, number, number]
// A place on the ground, and one in the world.
export type Flat = {readonly x: number; readonly z: number}
export type Spot = {readonly x: number; readonly y: number; readonly z: number}

// One degree.
export const RAD = Math.PI / 180
// Metres a second squared at which all that hangs or falls gains speed.
export const G = 9.81
// All round, in eight directions.
export const EIGHTHS = Array.makeBy(8, index => (index * Math.PI) / 4)
export const THRICE = [0, 1, 2] as const
export const FOUR = [0, 1, 2, 3] as const
export const FIVE = [0, 1, 2, 3, 4] as const
export const SEVEN = [0, 1, 2, 3, 4, 5, 6] as const

export function clamp(value: number, low = 0, high = 1) {
	if (value < low) return low
	return value > high ? high : value
}

// Effect's Number.max and Number.min take 3.6 ns against 0.6 here, and a step of the fight asks thousands of times.
export function larger(value: number, other: number) {
	return value > other ? value : other
}

export function smaller(value: number, other: number) {
	return value < other ? value : other
}

export function lerp(from: number, to: number, share: number) {
	return from + (to - from) * share
}

export function wrap(angle: number) {
	const turned = (angle + Math.PI) % (2 * Math.PI)
	return turned < 0 ? turned + Math.PI : turned - Math.PI
}

export function ease(share: number) {
	const t = clamp(share)
	return t * t * (3 - 2 * t)
}

export function easeLong(share: number) {
	const t = clamp(share)
	return t * t * t * (t * (6 * t - 15) + 10)
}

// How far a value has come from one bound to the other, starting and ending softly.
export function smooth(value: number, from: number, to: number) {
	return ease((value - from) / (to - from))
}

export function isFiniteNumber(value: number) {
	return value > -Infinity && value < Infinity
}

export function forRange(start: number, end: number, visit: (index: number) => void) {
	const cursor = {at: start}
	while (cursor.at < end) {
		visit(cursor.at)
		cursor.at += 1
	}
}

// One reader for each kind of array: one shared by all kinds stays slow.
export function f32(values: Float32Array, index: number) {
	return values[index] ?? 0
}
export function f64(values: Float64Array, index: number) {
	return values[index] ?? 0
}
export function u32(values: Uint32Array, index: number) {
	return values[index] ?? 0
}

export const mostOf = Array.reduce(-Infinity, larger)
