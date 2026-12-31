// Limestone that breaks in steps. River and shelf step on the same line of the rising land, and the river has eaten its
// step back into the shelf: a fall at the head of a walled bowl.
import {Number} from 'effect'

import {clamp, ease, larger, lerp, smooth} from './math.ts'
import {jutAt, noise} from './survey.ts'
import type {Soil} from './survey.ts'

// Land rises this much between two falls, and the river this much at each.
export const TREAD = 27
export const HEAD = 10.2
export const EATEN = 9

// Metres uphill from the nearest step, how many steps lie below, and how near that step is: 0 halfway to the next.
export function stepAt(continent: number, valley: number, grade: number) {
	const k = (continent - EATEN * (1 - smooth(valley, 9, 34))) / TREAD
	const n = Math.floor(k)
	return {below: n, metres: ((k - n - 0.5) * TREAD) / larger(0.09, grade), near: 4 * (k - n) * (1 - k + n)}
}

export function streamAt(continent: number, grade: number) {
	const step = stepAt(continent, 0, grade)
	// Between two falls the river only just runs, and the reaches of two steps meet at one height.
	const run = 0.6 * step.near * clamp(step.metres / 60, -1, 1)
	return (step.below + smooth(step.metres, -0.5, 0.5)) * HEAD + run + 0.4
}

// How much of the river comes down here, from 0 to 1: all of it at the step, over the whole breadth of its bed.
export function spills(spot: {readonly axis: number; readonly continent: number}, grade: number) {
	const step = stepAt(spot.continent, 0, grade)
	return (1 - smooth(Math.abs(step.metres), 1.2, 2.8)) * (1 - smooth(Math.abs(spot.axis), 6, 8))
}

// How far a sill of rock holds the water back beside a fall, where the bed is wider than the fall itself.
export function sills(spot: {readonly axis: number; readonly continent: number}, grade: number) {
	const step = stepAt(spot.continent, 0, grade)
	return (1 - smooth(Math.abs(step.metres), 3, 7)) * smooth(Math.abs(spot.axis), 6, 7.6)
}

function cliff(metres: number, high: number) {
	const scree = 0.2 * ease((metres + 11) / 10)
	const wall = 0.72 * ease((metres + 1.1) / 2.3)
	const brow = 0.08 * ease(Number.decrement(metres) / 8)
	return high * (scree + wall + brow)
}

// The bare shelves, before the river cuts its own bed.
export function shelfAt(
	// How steeply the land rises here, for each metre.
	spot: Soil & {readonly grade: number; readonly valley: number},
	seed: number
) {
	const far = smooth(spot.valley, 5, 13)
	const ragged = far * (noise(spot.x, spot.z, 21, seed + 71) * 5.5 + noise(spot.x, spot.z, 7.3, seed + 72) * 2.2)
	const step = stepAt(spot.continent, spot.valley, spot.grade)
	const jut = 2.2 * jutAt(spot.x, spot.z, seed)
	const metres = step.metres + ragged + far * jut
	// Half the wall stands back on a ledge where the bed between is soft.
	const ledge = smooth(noise(spot.x, spot.z, 46, seed + 73), -0.1, 0.25) * far
	const split = lerp(cliff(metres, HEAD), cliff(metres + 4.2, HEAD * 0.52) + cliff(metres - 4.2, HEAD * 0.48), ledge)
	const swell = noise(spot.x, spot.z, 38, seed + 74) * 1.5 + spot.grit * 0.45
	// Tables of harder stone stand above the shelves, away from the river.
	const back = smooth(spot.valley, 17, 30)
	const table = noise(spot.x, spot.z, 97, seed + 75) + noise(spot.x, spot.z, 24, seed + 76) * 0.13
	const land =
		back * (cliff((table - 0.12) * 62 + jut, 13) + cliff((table - 0.42) * 62 + jut, 16)) +
		step.below * HEAD +
		split +
		2.6 +
		far * (0.9 + swell)
	// The lowest shelf breaks off into the lakes.
	return lerp(Number.decrement(spot.continent * 0.5), land, smooth(spot.continent, -6, 7))
}
