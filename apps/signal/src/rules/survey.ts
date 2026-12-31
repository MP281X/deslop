// What the land is read from: hashed noise, one coarse survey of drainage, and the lattice everything is keyed by.
// Integer mixing and polynomial interpolation keep hosts and WebKit in agreement.
import {Number} from 'effect'

import {ease, larger, lerp} from './math.ts'

// Fields in a row of the country, so that a field's address is one number, exact in a double. 0 and 1 are left to the
// encounters of a land made by hand.
const ROWS = 67_108_864
export const WORLD_SEED = 1655
export const PITCH = 0.8
export const FIELD = 40
export const DISTRICT = 4 * FIELD
// One realm holds whole towns; none crosses its border.
export const REALM = 640

// One fall at most in every such square of the open country.
export const STRETCH = 3 * FIELD
export const AXES = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1]
] as const

export function basin(x: number, z: number) {
	return larger(Math.abs(x), Math.abs(z)) <= 20
}

export function scatter(x: number, z: number, seed: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Avalanche the two signed cell coordinates before scaling to [0,1).
	const a = Math.imul(x, 0x1f_12_3b_b5) ^ Math.imul(z, 0x5f_35_64_95) ^ Math.imul(seed, 0x6d_2b_79_f5)
	// oxlint-disable-next-line eslint/no-bitwise -- Integer avalanche.
	const b = Math.imul(a ^ (a >>> 16), 0x7f_eb_35_2d)
	// oxlint-disable-next-line eslint/no-bitwise -- Integer avalanche.
	const c = Math.imul(b ^ (b >>> 15), 0x84_6c_a6_8b)
	// oxlint-disable-next-line eslint/no-bitwise -- Interpret the result as unsigned.
	return ((c ^ (c >>> 16)) >>> 0) / 4_294_967_296
}

// How far each upright block of a bare wall stands out of it or back, from -0.5 to 0.5. Joints run two ways across the
// whole country, so that no wall is one smooth sheet.
export function jutAt(x: number, z: number, seed: number) {
	return scatter(Math.floor((0.83 * x + 0.55 * z) / 4.3), Math.floor((0.87 * z - 0.49 * x) / 3.7), seed + 77) - 0.5
}

export function noise(x: number, z: number, scale: number, key: number) {
	const u = x / scale
	const v = z / scale
	const i = Math.floor(u)
	const j = Math.floor(v)
	const a = ease(u - i)
	const b = ease(v - j)
	const right = Number.increment(i)
	const next = Number.increment(j)
	return Number.decrement(
		lerp(
			lerp(scatter(i, j, key), scatter(right, j, key), a),
			lerp(scatter(i, next, key), scatter(right, next, key), a),
			b
		) * 2
	)
}

// What the kinds of country shape their ground from: how high the land lies there, and how rough.
export type Soil = {readonly continent: number; readonly grit: number; readonly x: number; readonly z: number}

// Keep the coarse drainage survey separate from the rock detail. A fall
// needs a real channel, high ground on both banks and a downhill run.
export function survey(x: number, z: number, seed: number) {
	const u = x + noise(x, z, 107, seed) * 24 + noise(x, z, 35, seed + 7) * 4
	const v = z + noise(z, x, 94, seed + 2) * 19
	const a = u * 0.8 - v * 0.6
	const b = v * 0.8 + u * 0.6
	const continent = noise(a, b, 313, seed + 3) * 47 + noise(u, v, 137, seed + 4) * 13 + 23
	return {a, axis: (noise(a, b, 89, seed + 10) + noise(u, v, 31, seed + 11) * 0.086) * 62, b, continent, u, v}
}

export function fieldKey(i: number, j: number) {
	return (i + ROWS / 2) * ROWS + j + ROWS / 2 + 2
}
export function fieldAt(key: number) {
	const i = Math.floor((key - 2) / ROWS)
	return {i: i - ROWS / 2, j: key - 2 - i * ROWS - ROWS / 2}
}
