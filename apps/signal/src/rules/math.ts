import {MutableRef, Number} from 'effect'

import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'

export type Vec3 = readonly [number, number, number]

export function clamp(value: number, low = 0, high = 1) {
	if (value < low) return low
	return value > high ? high : value
}

export function lerp(from: number, to: number, share: number) {
	return from + (to - from) * share
}

export function wrap(angle: number) {
	return exactAtan2(exactSin(angle), exactCos(angle))
}

export function dist2d(ax: number, az: number, bx: number, bz: number) {
	return exactHypot(ax - bx, az - bz)
}

export function isFiniteNumber(value: number) {
	return value > -Infinity && value < Infinity
}

export function forRange(start: number, end: number, visit: (index: number) => void) {
	const cursor = MutableRef.make(start)
	while (cursor.current < end) {
		visit(cursor.current)
		MutableRef.increment(cursor)
	}
}

export function nextDice(dice: number) {
	return Math.imul(Number.sum(dice, 0x6d_2b_79_f5), 1)
}

export function atNum(values: ArrayLike<number>, index: number) {
	return values[index] ?? 0
}
