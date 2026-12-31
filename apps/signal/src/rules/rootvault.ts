// Moist, broken ground under the great trees. Lanes washed out between their roots run deep enough to hide in; whoever
// walks on top of the banks sees further and is seen.
import {Number} from 'effect'

import {larger, lerp, smooth} from './math.ts'
import {noise} from './survey.ts'

type Spot = {
	readonly continent: number
	readonly grit: number
	readonly valley: number
	readonly x: number
	readonly z: number
}

// How deep a lane lies below its banks, in metres: deeper than a hero, shallower than a jump. It runs out into a ramp every so often.
export function laneAt(x: number, z: number, seed: number) {
	const line = Math.abs(noise(x, z, 83, seed + 91) + noise(x, z, 27, seed + 92) * 0.24)
	return 4.6 * smooth(noise(x, z, 64, seed + 93), -0.45, 0.1) * (1 - smooth(line, 0.055, 0.1))
}

export function floorAt(spot: Spot, seed: number) {
	const swell =
		noise(spot.x, spot.z, 71, seed + 94) * 3.4 + noise(spot.x, spot.z, 23, seed + 95) * 1.1 + spot.grit * 0.4
	// Old banks step up once or twice between the lanes.
	const bank =
		smooth(noise(spot.x, spot.z, 58, seed + 96) + noise(spot.x, spot.z, 17, seed + 97) * 0.16, 0.16, 0.24) * 3.1
	const land = larger(1.4, spot.continent * 0.42) + swell + bank + 3
	const cut = laneAt(spot.x, spot.z, seed) * smooth(spot.valley, 9, 18)
	return lerp(Number.decrement(spot.continent * 0.5), land - cut, smooth(spot.continent, -6, 7))
}
