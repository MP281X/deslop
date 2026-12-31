// Shared deterministic weather clock and wind vector for rules, rendering and sound.
import {Schema} from 'effect'

import {exactHypot, exactSin} from './exact.ts'
import {smooth} from './math.ts'

export const STORM_SEED = 7
export const WIND = {speed: 7, x: 0.87, z: 0.5} as const
const WIND_LEN = exactHypot(WIND.x, WIND.z)
export const WIND_UNIT = {x: WIND.x / WIND_LEN, z: WIND.z / WIND_LEN} as const

export const SkyKind = Schema.Literals(['fog', 'hour', 'rain', 'wind'])
export type Sky = Record<typeof SkyKind.Type, number>
export const CLEAR: Readonly<Sky> = {fog: 0, hour: 0, rain: 0, wind: 1}

// Wind gust strength from 0 to 1 at the shared server clock.
export function gustAt(seconds: number) {
	return smooth(0.5 + 0.5 * exactSin(seconds * 0.47 + STORM_SEED) * exactSin(1 + seconds * 0.19), 0.1, 0.9)
}
