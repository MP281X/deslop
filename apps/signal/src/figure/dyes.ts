// The server deals the colours, so that everybody sees one player in the same one. Beyond the first eight a second dye
// tells them apart.
import {Array, Option, pipe} from 'effect'

import {COLOURS} from '#rules/wire.ts'

// Hand-painted gouache livery: terracotta vermilion, cerulean, warm ochre, plum indigo,
// verdigris sage, rose madder, pine moss and deep petrol. Readable, never neon.
const DYES = [0x89_25_10, 0x42_86_cf, 0xdc_ac_32, 0x6f_40_9c, 0x4c_b8_8c, 0xd2_5e_88, 0x5c_86_24, 0x14_48_5c] as const

// None for who has no colour: an enemy.
export function dyesOf(colour: number) {
	return pipe(
		colour,
		Option.liftPredicate(one => one >= 0),
		Option.map(one => ({
			main: DYES[one % COLOURS] ?? DYES[0],
			trim: DYES[(one + Math.floor(one / COLOURS)) % COLOURS] ?? DYES[0]
		}))
	)
}

// Red, green and blue, 0 to 1.
export function channels(dye: number) {
	return Array.map([65_536, 256, 1], place => (Math.floor(dye / place) % 256) / 255)
}
