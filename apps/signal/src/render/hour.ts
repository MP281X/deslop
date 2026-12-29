// Sunlit Lagoon, with lighting from the shared fight.

import {lerp} from '#rules/math.ts'
import type {Sky} from '#rules/weather.ts'

// The low western sky is behind the limestone rim. Keep the last warm
// light above it so that even the far rail still casts onto the deck.
const STAGES = [
	{night: 0, sun: [-4.17, 1.14]},
	{night: 0.5, sun: [-2.53, 0.974]},
	{night: 1, sun: [-2.23, 0.72]}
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
		sun: [lerp(from.sun[0], to.sun[0], share), lerp(from.sun[1], to.sun[1], share)] as const
	}
}
