// The server deals the colours, so that everybody sees one player in the same one. Beyond the first eight a second dye
// tells them apart.
import {Array, Option, pipe} from 'effect'

import {COLOURS} from '#rules/wire.ts'

// Orange, blue, yellow, violet, turquoise, pink, green and petrol, in the painter's RGB. Red and white are an enemy's.
const DYES = [0xff_98_38, 0x5a_aa_ff, 0xf2_de_2a, 0x7d_4b_c8, 0x2f_dc_b8, 0xff_8a_cb, 0x6a_a0_2a, 0x1c_7a_80] as const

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
