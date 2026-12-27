// Hour and weather, the same for everybody from the server's clock: zero is the middle of the long dusk.
import {Array, Number, Struct, pipe} from 'effect'

import {lerp, smooth} from '#rules/math.ts'

// Minutes of rain.
const RAIN = 6
// Minutes from one rain to the next.
const STORMS = 41.5
// Minutes it takes to start.
const WET = 1.75
// Minutes in which one part of the day turns into the next.
const PASSAGE = 3
const PARTS = [
	{minutes: 16, night: 0.5, sun: [-2.31, 0.265]},
	{minutes: 8, night: 1, sun: [-2.78, 0.334]},
	{minutes: 8, night: 0.24, sun: [-3.36, 0.213]},
	{minutes: 8, night: 0.04, sun: [-2.86, 0.467]}
] as const
const DUSK = PARTS[0]
const ENDS = pipe(
	PARTS,
	Array.scan(0, (sum, part) => sum + part.minutes),
	Array.drop(1)
)

function wrapped(value: number, size: number) {
	return value - size * Math.floor(value / size)
}

export function hourOf(seconds: number) {
	const minutes = seconds / 60
	const now = wrapped(minutes + (DUSK.minutes - PASSAGE) / 2, Number.sumAll(Array.map(PARTS, Struct.get('minutes'))))
	const index = Array.countBy(ENDS, end => now >= end)
	const part = PARTS[index] ?? DUSK
	const next = PARTS[Number.increment(index)] ?? DUSK
	const left = (ENDS[index] ?? now) - now
	const share = smooth(1 - left / PASSAGE, 0, 1)
	const storm = Math.abs(wrapped(minutes + STORMS / 2 - 5, STORMS) - STORMS / 2)
	return {
		night: lerp(part.night, next.night, share),
		rain: smooth(0.5 + (RAIN / 2 - storm) / WET, 0, 1),
		sun: [lerp(part.sun[0], next.sun[0], share), lerp(part.sun[1], next.sun[1], share)] as const
	}
}
