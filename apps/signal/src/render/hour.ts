// Sunlit Lagoon, with lighting from the shared fight.

import {lerp} from '#rules/math.ts'
import type {Sky} from '#rules/weather.ts'

// Light travels behind the ridge at low sun, then the moon rises.
const STAGES = [
	{night: 0, sun: [-3.72, 0.68]},
	{night: 0.5, sun: [-2.93, 0.215]},
	{night: 1, sun: [-3.02, 0.39]}
] as const
export function hourOf(sky: Readonly<Sky>) {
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
