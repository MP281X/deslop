// Hour and weather, the same for everybody from the server's clock: a new world starts in sunlight.
import {Array, MutableRef, Number, Option, Struct, pipe} from 'effect'

import {lerp, smooth} from '#rules/math.ts'

// Minutes of rain.
const RAIN = 4
// Minutes from one rain to the next.
const STORMS = 41.5
// Minutes it takes to start.
const WET = 1.75
// Minutes in which one part of the day turns into the next.
const PASSAGE = 3
const PARTS = [
	{minutes: 5, night: 0.5, sun: [-2.31, 0.265]},
	{minutes: 5, night: 1, sun: [-2.78, 0.334]},
	{minutes: 5, night: 0.24, sun: [-3.36, 0.213]},
	{minutes: 30, night: 0.04, sun: [-2.86, 0.467]}
] as const
// Day, dusk and moonlight, each half an hour of Dev mode's slider from the next.
const STAGES = [PARTS[3], PARTS[0], PARTS[1]] as const
const DUSK = PARTS[0]
const ENDS = pipe(
	PARTS,
	Array.scan(0, (sum, part) => sum + part.minutes),
	Array.drop(1)
)

function wrapped(value: number, size: number) {
	return value - size * Math.floor(value / size)
}

function clockHour(seconds: number) {
	const minutes = seconds / 60
	const now = wrapped(minutes + (ENDS[2] ?? 0), Number.sumAll(Array.map(PARTS, Struct.get('minutes'))))
	const index = Array.countBy(ENDS, end => now >= end)
	const part = PARTS[index] ?? DUSK
	const next = PARTS[Number.increment(index)] ?? DUSK
	const left = (ENDS[index] ?? now) - now
	const share = smooth(1 - left / PASSAGE, 0, 1)
	const storm = Math.abs(wrapped(minutes + STORMS / 2 - 16, STORMS) - STORMS / 2)
	return {
		night: lerp(part.night, next.night, share),
		rain: smooth(0.5 + (RAIN / 2 - storm) / WET, 0, 1),
		sun: [lerp(part.sun[0], next.sun[0], share), lerp(part.sun[1], next.sun[1], share)] as const
	}
}

// Hour, rain, wind and fog that Dev mode puts in the place of the clock's, 0 to 1 each.
export const staged = MutableRef.make(
	Option.none<{readonly fog: number; readonly hour: number; readonly rain: number; readonly wind: number}>()
)

export function hourOf(seconds: number) {
	return Option.match(staged.current, {
		onNone: () => ({fog: 0, wind: 0.5, ...clockHour(seconds)}),
		onSome: sky => {
			const late = sky.hour > 0.5
			const from = late ? STAGES[1] : STAGES[0]
			const to = late ? STAGES[2] : STAGES[1]
			const share = sky.hour * 2 - (late ? 1 : 0)
			return {
				fog: sky.fog,
				night: lerp(from.night, to.night, share),
				rain: sky.rain,
				sun: [lerp(from.sun[0], to.sun[0], share), lerp(from.sun[1], to.sun[1], share)] as const,
				wind: sky.wind
			}
		}
	})
}
