// The server deals the colours, so that everybody sees one player in the same one. Beyond the first eight a second dye
// tells them apart.
import {Array, Number, Option, pipe} from 'effect'

import {f32} from '#rules/math.ts'
import {COLOURS} from '#rules/wire.ts'

// Hand-painted gouache livery: terracotta vermilion, cerulean, warm ochre, plum indigo,
// verdigris sage, rose madder, pine moss and deep petrol. Readable, never neon.
const DYES = [0x89_25_10, 0x42_86_cf, 0xdc_ac_32, 0x6f_40_9c, 0x4c_b8_8c, 0xd2_5e_88, 0x5c_86_24, 0x14_48_5c] as const

// What they wear. The first one's red shines; his marks are darker, or one would take them for an enemy's.
const CLOTHS = [0xd6_46_20, ...Array.drop(DYES, 1)]

function pairOf(dyes: readonly number[], one: number) {
	return {main: dyes[one % COLOURS] ?? DYES[0], trim: dyes[(one + Math.floor(one / COLOURS)) % COLOURS] ?? DYES[0]}
}

// None for who has no colour: an enemy.
export function dyesOf(colour: number) {
	return pipe(
		colour,
		Option.liftPredicate(one => one >= 0),
		Option.map(one => ({cloth: pairOf(CLOTHS, one), ...pairOf(DYES, one)}))
	)
}

// Red, green and blue, 0 to 1.
export function channels(dye: number) {
	return Array.map([65_536, 256, 1], place => (Math.floor(dye / place) % 256) / 255)
}

// Rust turns to ash, or an enemy in it is the hero at a glance: three tones each of so many stuffs, four words a tone.
export function ashDyes(words: Float32Array, stuffs: number) {
	for (const at of Array.makeBy(stuffs * 3, nth => nth * 4)) {
		const red = f32(words, at)
		if (red > 1.9 * f32(words, Number.increment(at))) words.set([red * 0.52, red * 0.49, red * 0.5], at)
	}
}
