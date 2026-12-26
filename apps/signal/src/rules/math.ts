import {MutableRef, Number} from 'effect'

export type Vec3 = readonly [number, number, number]

export function clamp(value: number, low = 0, high = 1) {
	if (value < low) return low
	return value > high ? high : value
}

export function forRange(start: number, end: number, visit: (index: number) => void) {
	const cursor = MutableRef.make(start)
	while (cursor.current < end) {
		visit(cursor.current)
		MutableRef.increment(cursor)
	}
}

export function lerp(from: number, to: number, share: number) {
	return from + (to - from) * share
}

export function between(from: Vec3, to: Vec3, share: number) {
	return [lerp(from[0], to[0], share), lerp(from[1], to[1], share), lerp(from[2], to[2], share)] satisfies Vec3
}

// From 0 at `from` to 1 at `to`, easing in and out.
export function soft(value: number, from = 0, to = 1) {
	const share = clamp((value - from) / (to - from))
	return share * share * (3 - 2 * share)
}

export function wrap(angle: number) {
	return Math.atan2(Math.sin(angle), Math.cos(angle))
}

export function damp(from: number, to: number, rate: number, dt: number) {
	return to + (from - to) * Math.exp(-dt * rate)
}

// The next number of a row of dice whose whole memory is one integer, so it travels in a snapshot.
export function nextDice(dice: number) {
	return Math.imul(Number.sum(dice, 0x6d_2b_79_f5), 1)
}

// What such a number shows, from 0 up to 1.
export function shown(dice: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 mixes 32-bit integers.
	const first = Math.imul(dice ^ (dice >>> 15), 1 | dice)
	// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 mixes 32-bit integers.
	const second = (first + Math.imul(first ^ (first >>> 7), 61 | first)) ^ first
	// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 ends as an unsigned 32-bit integer.
	return ((second ^ (second >>> 14)) >>> 0) / 4_294_967_296
}
