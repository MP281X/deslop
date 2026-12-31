// Limestone that breaks in steps. River and shelf step on the same line of the rising land, and the river has eaten its
// step back into the shelf: a fall at the head of a walled bowl.
import {clamp, ease, larger, lerp, smooth} from './math.ts'
import {noise} from './watershed.ts'

// Land rises this much between two falls, and the river this much at each.
export const TREAD = 27
export const HEAD = 10.2
export const EATEN = 9

type Spot = {
	readonly continent: number
	// How steeply the land rises here, for each metre.
	readonly grade: number
	readonly grit: number
	readonly valley: number
	readonly x: number
	readonly z: number
}

// Metres uphill from the nearest step, and how many steps lie below.
export function stepAt(continent: number, valley: number, grade: number) {
	const eaten = EATEN * (1 - smooth(valley, 9, 34))
	const k = (continent - eaten) / TREAD
	const n = Math.floor(k)
	return {below: n, metres: ((k - n - 0.5) * TREAD) / larger(0.09, grade)}
}

export function streamAt(continent: number, grade: number) {
	const step = stepAt(continent, 0, grade)
	// Between two falls the river only just runs.
	return (step.below + smooth(step.metres, -0.5, 0.5)) * HEAD + 0.6 * clamp(step.metres / 60, -1, 1) + 0.4
}

function cliff(metres: number, high: number) {
	const scree = 0.2 * ease((metres + 11) / 10)
	const wall = 0.72 * ease((metres + 1.1) / 2.3)
	const brow = 0.08 * ease((metres - 1) / 8)
	return high * (scree + wall + brow)
}

// The bare shelves, before the river cuts its own bed.
export function shelfAt(spot: Spot, seed: number) {
	const {x, z} = spot
	const far = smooth(spot.valley, 5, 13)
	const ragged = far * (noise(x, z, 21, seed + 71) * 5.5 + noise(x, z, 7.3, seed + 72) * 2.2)
	const step = stepAt(spot.continent, spot.valley, spot.grade)
	const metres = step.metres + ragged
	// Half the wall stands back on a ledge where the bed between is soft.
	const ledge = smooth(noise(x, z, 46, seed + 73), -0.1, 0.25) * far
	const split = lerp(cliff(metres, HEAD), cliff(metres + 4.2, HEAD * 0.52) + cliff(metres - 4.2, HEAD * 0.48), ledge)
	const swell = noise(x, z, 38, seed + 74) * 1.5 + spot.grit * 0.45
	// Tables of harder stone stand above the shelves, away from the river.
	const back = smooth(spot.valley, 17, 30)
	const table = noise(x, z, 97, seed + 75) + noise(x, z, 24, seed + 76) * 0.13
	const tables = back * (cliff((table - 0.12) * 62, 13) + cliff((table - 0.42) * 62, 16))
	const land = tables + step.below * HEAD + split + 2.6 + far * (0.9 + swell)
	// The lowest shelf breaks off into the lakes.
	return lerp(spot.continent * 0.5 - 1, land, smooth(spot.continent, -6, 7))
}
