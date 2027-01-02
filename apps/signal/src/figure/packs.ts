// The packed bodies, and how each was packed.
import {Schema} from 'effect'

import cagedUrl from './caged.bin?url'
import counts from './carvings.json' with {type: 'json'}
import doormanUrl from './doorman.bin?url'
import foeUrl from './foe.bin?url'
import halfUrl from './half.bin?url'
import heroUrl from './hero.bin?url'
import pavingUrl from './paving.bin?url'
import sentinelUrl from './sentinel.bin?url'
import stalkerUrl from './stalker.bin?url'
import tornUrl from './torn.bin?url'

// The two stone bodies have a single wash instead of separate garment channels.
const CARVING = {art: {h: 64, levels: 5, w: 128}, body: 0, cuts: [], made: 'carved', pane: 0, steps: []} as const

// The size of most pictures.
const SHEET = {h: 648, levels: 6, w: 1296} as const

const Made = Schema.Literals(['carved', 'packed', 'sewn'])

export type FigurePack = {
	readonly art: Art
	// Bytes of the body; the picture follows, a part for each of its colours.
	readonly body: number
	readonly corners: number
	readonly cuts: readonly number[]
	// Packed once and for all, carved by dev/blender/keepers.py, or sewn by dev/blender/hero.py.
	readonly made: typeof Made.Type
	// The first so many corners are a window onto a burning street, which has a program of its own.
	readonly pane: number
	readonly points: number
	readonly steps: readonly number[]
	readonly strokes: number
	readonly url: string
}

export type Art = {readonly h: number; readonly levels: number; readonly w: number}

export const CAGED_PACK: FigurePack = {
	art: SHEET,
	body: 67_373,
	corners: 20_526,
	cuts: [7976, 8272, 26_072, 20_149],
	made: 'packed',
	pane: 0,
	points: 7003,
	steps: [28, 60, 52, 80],
	strokes: 1850,
	url: cagedUrl
}

export const DOORMAN_PACK: FigurePack = {
	art: SHEET,
	body: 85_154,
	corners: 23_952,
	cuts: [11_107, 19_901, 26_791, 23_324],
	made: 'packed',
	pane: 0,
	points: 8890,
	steps: [20, 28, 28, 60],
	strokes: 2601,
	url: doormanUrl
}

export const FOE_PACK: FigurePack = {
	art: SHEET,
	body: 84_724,
	corners: 28_251,
	cuts: [7021, 6578, 21_722, 20_835],
	made: 'packed',
	pane: 0,
	points: 8959,
	steps: [28, 60, 52, 80],
	strokes: 2009,
	url: foeUrl
}

export const HALF_PACK: FigurePack = {
	art: SHEET,
	body: 71_048,
	corners: 23_106,
	cuts: [10_437, 10_091, 25_063, 15_271],
	made: 'packed',
	pane: 0,
	points: 7997,
	steps: [28, 60, 52, 80],
	strokes: 1469,
	url: halfUrl
}

export const HERO_PACK: FigurePack = {
	art: {h: 1024, levels: 6, w: 1024},
	body: 0,
	...counts.hero,
	cuts: [],
	made: 'sewn',
	pane: 0,
	steps: [],
	url: heroUrl
}

export const PAVING_PACK: FigurePack = {
	art: SHEET,
	body: 23_633,
	corners: 6594,
	cuts: [5562, 8029, 1223, 19_429],
	made: 'packed',
	pane: 0,
	points: 2617,
	steps: [20, 28, 28, 60],
	strokes: 604,
	url: pavingUrl
}

export const SENTINEL_PACK: FigurePack = {...CARVING, ...counts.sentinel, url: sentinelUrl}
export const STALKER_PACK: FigurePack = {...CARVING, ...counts.stalker, url: stalkerUrl}

export const TORN_PACK: FigurePack = {
	art: {h: 2016, levels: 7, w: 2016},
	body: 36_335,
	corners: 12_654,
	cuts: [99_049, 63_395, 52_325, 60_164],
	made: 'packed',
	pane: 459,
	points: 3965,
	steps: [16, 20, 20, 60],
	strokes: 907,
	url: tornUrl
}
