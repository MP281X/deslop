// The packed bodies, and how each was packed.
import cagedUrl from './caged.bin?url'
import foeUrl from './foe.bin?url'
import halfUrl from './half.bin?url'
import heroUrl from './hero.bin?url'

export type FigurePack = {
	// Bytes of the body; the picture follows, a part for each of its colours.
	readonly body: number
	readonly corners: number
	readonly cuts: readonly number[]
	readonly points: number
	readonly steps: readonly number[]
	readonly strokes: number
	readonly url: string
}

export const ART = {h: 648, levels: 6, w: 1296} as const

export const CAGED_PACK: FigurePack = {
	body: 67_373,
	corners: 20_526,
	cuts: [7976, 8272, 26_072, 20_149],
	points: 7003,
	steps: [28, 60, 52, 80],
	strokes: 1850,
	url: cagedUrl
}

export const FOE_PACK: FigurePack = {
	body: 84_724,
	corners: 28_251,
	cuts: [7021, 6578, 21_722, 20_835],
	points: 8959,
	steps: [28, 60, 52, 80],
	strokes: 2009,
	url: foeUrl
}

export const HALF_PACK: FigurePack = {
	body: 71_048,
	corners: 23_106,
	cuts: [10_437, 10_091, 25_063, 15_271],
	points: 7997,
	steps: [28, 60, 52, 80],
	strokes: 1469,
	url: halfUrl
}

export const HERO_PACK: FigurePack = {
	body: 86_477,
	corners: 28_311,
	cuts: [14_433, 9972, 52_294, 21_700],
	points: 9015,
	steps: [24, 60, 30, 80],
	strokes: 1902,
	url: heroUrl
}
