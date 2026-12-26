// Points and directions in metres, y up, and the dice the builders throw.
import {lerp, nextDice, shown} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// All the way around.
export const TAU = Math.PI * 2
export const UP: Vec3 = [0, 1, 0]
export const RIGHT: Vec3 = [1, 0, 0]
export const OUT: Vec3 = [0, 0, 1]

export function add(a: Vec3, b: Vec3, share = 1) {
	return [a[0] + b[0] * share, a[1] + b[1] * share, a[2] + b[2] * share] satisfies Vec3
}

export function scaled(a: Vec3, by: number) {
	return [a[0] * by, a[1] * by, a[2] * by] satisfies Vec3
}

export function between(a: Vec3, b: Vec3, share: number) {
	return add(a, add(b, a, -1), share)
}

export function cross(a: Vec3, b: Vec3) {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] satisfies Vec3
}

export function unit(a: Vec3) {
	const size = Math.hypot(a[0], a[1], a[2])
	return size === 0 ? a : scaled(a, 1 / size)
}

// The way from `a` to `b`, one metre long.
export function toward(a: Vec3, b: Vec3) {
	return unit(add(b, a, -1))
}

export function distance(a: Vec3, b: Vec3) {
	return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
}

// Somewhere in the world with axes of its own, turned about the upright.
export function frame(at: Vec3, angle = 0) {
	const cos = Math.cos(angle)
	const sin = Math.sin(angle)
	return (x = 0, y = 0, z = 0) => [at[0] + x * cos + z * sin, at[1] + y, at[2] + z * cos - x * sin] satisfies Vec3
}

// The same seed always throws the same row, so a world comes out the same each time it is built.
export class Dice {
	private memory: number

	constructor(seed: number) {
		this.memory = seed
	}

	// From 0 up to 1.
	roll() {
		this.memory = nextDice(this.memory)
		return shown(this.memory)
	}

	within(low: number, high: number) {
		return lerp(low, high, this.roll())
	}

	pick(count: number) {
		return Math.floor(this.roll() * count)
	}
}
