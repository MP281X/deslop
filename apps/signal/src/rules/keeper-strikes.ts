import {Number, Predicate} from 'effect'

import {exactAtan2, exactHypot} from './exact.ts'
import type {Flat} from './math.ts'
import {clamp, wrap} from './math.ts'
import type {Motion} from './motion.ts'

// Distances to leave between the roots at contact. The step is chosen before
// commitment; a side roll after that never drags the edge around with it.
const DISTANCE: Readonly<Record<string, number>> = {bound: 2.34, broadside: 2.37, rip: 2.87, sluice: 2.97, weight: 3.37}
// First range, travel per metre, maximum travel (seconds).
const DELAYS: Readonly<Record<string, readonly [number, number, number]>> = {
	bound: [1.65, 0.04, 0.075],
	crossing: [2.35, 0.027, 0.15],
	rivet: [2.15, 0.05, 0.083]
}
const BEAT: Readonly<Record<string, number>> = {broadside: 0.075, nail: 0.05, rip: 0.058, sluice: 0.083, weight: 0.025}
export const BREAK = 0.46
export const GAP = 1.14

// It runs over the ground, instead of an edge through the air.
export function isFront(move: Motion) {
	return move.name === 'breakwater' || move.name === 'close'
}

// The leading edge takes seven or eight tenths to cross the floor; every point stays
// dangerous for twelve ticks. The claw opening is fixed on the animal's left.
function crossing(move: Motion) {
	return move.bite[1] - move.touch - 0.1
}

export function keeperStep(move: Motion, range: number) {
	const far: number = move.lunge.far
	return far === 0 || move.name === 'crossing' ? 1 : clamp((range - (DISTANCE[move.name] ?? 0)) / far, -1, 1)
}

// Close each tell on the passing edge. Offsets measured against a standing
// target in the sweep; the tell never decides whether the attack connects.
// A front is told until it is at whoever stands that far away, not until it sets out.
export function keeperContact(move: Motion, range: number) {
	if (isFront(move)) {
		const inward = move.name === 'close'
		return move.touch + clamp(inward ? 1 - range / 7 : range / 8) * crossing(move)
	}
	const delay = DELAYS[move.name]
	if (Predicate.isUndefined(delay)) return move.touch + (BEAT[move.name] ?? 0)
	return move.touch + clamp((range - delay[0]) * delay[1], 0, delay[2])
}

export function frontRadius(move: Motion, time: number) {
	const inward = move.name === 'close'
	const progress = (time - move.touch) / crossing(move)
	return inward ? 7 * (1 - progress) : 8 * progress
}

export function throughGap(dx: number, dz: number, yaw: number) {
	return Math.abs(wrap(exactAtan2(dx, dz) - yaw - GAP)) < BREAK
}

export function atFront(move: Motion, time: number, offset: Flat, yaw: number) {
	if (!Number.between(time, {maximum: move.bite[1], minimum: move.touch})) return false
	const distance = exactHypot(offset.x, offset.z)
	const inward = move.name === 'close'
	if (distance > (inward ? 7 : 8) || (inward && throughGap(offset.x, offset.z, yaw))) return false
	const leads = frontRadius(move, time)
	const trails = frontRadius(move, time - 0.1)
	return inward ? distance >= leads && distance < trails : distance <= leads && distance > trails
}
