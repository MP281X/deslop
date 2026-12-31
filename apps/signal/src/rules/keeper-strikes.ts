import {Number} from 'effect'

// Distances to leave between the roots at contact. The step is chosen before
// commitment; a side roll after that never drags the edge around with it.
import {exactAtan2, exactHypot} from './exact.ts'
import {clamp, wrap} from './math.ts'
import type {Motion} from './motion.ts'

const DISTANCE: Readonly<Record<string, number>> = {bound: 2.34, broadside: 2.37, rip: 2.87, sluice: 2.97, weight: 3.37}
export const BREAK = 0.46
export const GAP = 1.14

export function keeperStep(move: Motion, range: number) {
	const far: number = move.lunge.far
	return far === 0 || move.name === 'crossing' ? 1 : clamp((range - (DISTANCE[move.name] ?? 0)) / far, -1, 1)
}

// The leading edge takes eight tenths to cross the floor; every point stays
// dangerous for twelve ticks. The claw opening is fixed on the animal's left.
export function frontRadius(move: Motion, time: number) {
	const inward = move.name === 'close'
	const span = move.bite[1] - move.touch - 0.1
	const progress = (time - move.touch) / span
	return inward ? 7 * (1 - progress) : 8 * progress
}

export function throughGap(dx: number, dz: number, yaw: number) {
	return Math.abs(wrap(exactAtan2(dx, dz) - yaw - GAP)) < BREAK
}

export function atFront(move: Motion, time: number, dx: number, dz: number, yaw: number) {
	if (!Number.between(time, {maximum: move.bite[1], minimum: move.touch})) return false
	const distance = exactHypot(dx, dz)
	const inward = move.name === 'close'
	if (distance > (inward ? 7 : 8) || (inward && throughGap(dx, dz, yaw))) return false
	const leads = frontRadius(move, time)
	const trails = frontRadius(move, time - 0.1)
	return inward ? distance >= leads && distance < trails : distance <= leads && distance > trails
}
