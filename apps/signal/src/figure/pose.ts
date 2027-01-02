// One body as the graphics chip reads him: rows of four numbers, written where they are sent from.
import {Array, Number, Option, Predicate, Record} from 'effect'

import {ashDyes, dyesOf} from './dyes.ts'
import {stoneDyes} from './keeper-bind.ts'
import {HALF_LOOK, HERO_LOOK, SENTINEL_LOOK, STALKER_LOOK} from './looks.ts'
import type {Look} from './looks.ts'

import {f32} from '#rules/math.ts'

// The cloths lie one after the other from this row on.
const CLOTH = 67
// The most ribbons of one body.
const BANDS = 8
// Rows before the colours.
export const TONES = 242
// What bodies are made of, three colours each.
export const STUFFS = 33
export const POSE_WORDS = (TONES + STUFFS * 3) * 4
// Points of a ribbon.
export const KNOTS = 16
export const BAND_WORDS = BANDS * KNOTS * 4
// The brush strokes behind an open hood go with its ribbons.
export const STROKED = BANDS + 3

// Exact sun, sky and shade tone table from lab/cast/paint.wgsl.js.
const CAST_TONES = new Float32Array([
	0.76, 0.67, 0.535, 0, 0.565, 0.48, 0.395, 0, 0.3, 0.24, 0.24, 0, 1, 0.965, 0.87, 0, 0.905, 0.85, 0.745, 0, 0.66, 0.59,
	0.545, 0, 0.85, 0.318, 0.165, 0, 0.665, 0.205, 0.122, 0, 0.37, 0.098, 0.095, 0, 0.42, 0.145, 0.115, 0, 0.3, 0.095,
	0.09, 0, 0.17, 0.056, 0.072, 0, 0.53, 0.375, 0.265, 0, 0.385, 0.26, 0.195, 0, 0.185, 0.12, 0.115, 0, 0.52, 0.16, 0.1,
	0, 0.355, 0.105, 0.08, 0, 0.16, 0.06, 0.065, 0, 0.86, 0.785, 0.66, 0, 0.65, 0.575, 0.495, 0, 0.355, 0.295, 0.295, 0,
	0.605, 0.525, 0.42, 0, 0.44, 0.37, 0.3, 0, 0.225, 0.18, 0.175, 0, 0.56, 0.45, 0.34, 0, 0.405, 0.315, 0.245, 0, 0.19,
	0.145, 0.14, 0, 0.66, 0.2, 0.125, 0, 0.48, 0.13, 0.095, 0, 0.23, 0.068, 0.075, 0, 0.075, 0.05, 0.07, 0, 0.06, 0.04,
	0.06, 0, 0.04, 0.028, 0.048, 0, 0.41, 0.425, 0.53, 0, 0.265, 0.275, 0.385, 0, 0.12, 0.115, 0.195, 0, 0.17, 0.15, 0.19,
	0, 0.115, 0.1, 0.145, 0, 0.06, 0.05, 0.08, 0, 0.33, 0.325, 0.4, 0, 0.22, 0.215, 0.29, 0, 0.115, 0.11, 0.165, 0, 0.56,
	0.33, 0.23, 0, 0.37, 0.225, 0.18, 0, 0.15, 0.1, 0.11, 0, 0.59, 0.44, 0.325, 0, 0.42, 0.308, 0.24, 0, 0.202, 0.148,
	0.142, 0, 0.47, 0.445, 0.44, 0, 0.33, 0.312, 0.335, 0, 0.15, 0.138, 0.185, 0, 0.56, 0.5, 0.42, 0, 0.4, 0.35, 0.315, 0,
	0.185, 0.155, 0.18, 0, 0.19, 0.165, 0.18, 0, 0.13, 0.112, 0.14, 0, 0.066, 0.056, 0.088, 0, 0.3, 0.76, 0.96, 0, 0.3,
	0.76, 0.96, 0, 0.3, 0.76, 0.96, 0, 0.64, 0.64, 0.64, 0, 0.45, 0.45, 0.49, 0, 0.2, 0.195, 0.26, 0, 0.5, 0.19, 0.135, 0,
	0.345, 0.115, 0.095, 0, 0.17, 0.055, 0.075, 0, 0.06, 0.048, 0.08, 0, 0.06, 0.048, 0.08, 0, 0.06, 0.048, 0.08, 0,
	0.985, 0.95, 0.865, 0, 0.86, 0.81, 0.74, 0, 0.56, 0.5, 0.505, 0, 0.87, 0.79, 0.65, 0, 0.68, 0.59, 0.49, 0, 0.35,
	0.285, 0.285, 0, 0.4, 0.32, 0.29, 0, 0.29, 0.225, 0.215, 0, 0.15, 0.11, 0.13, 0, 0.1, 0.11, 0.26, 0, 0.1, 0.11, 0.26,
	0, 0.1, 0.11, 0.26, 0, 0.965, 0.885, 0.735, 0, 0.8, 0.69, 0.56, 0, 0.46, 0.375, 0.385, 0, 1, 0.7, 0.28, 0, 1, 0.45,
	0.12, 0, 0.8, 0.2, 0.06, 0, 0.6, 0.335, 0.215, 0, 0.4, 0.2, 0.15, 0, 0.18, 0.09, 0.11, 0, 0.87, 0.285, 0.14, 0, 0.61,
	0.165, 0.1, 0, 0.29, 0.075, 0.09, 0, 0.225, 0.195, 0.26, 0, 0.14, 0.117, 0.172, 0, 0.07, 0.056, 0.092, 0, 0.655, 0.63,
	0.59, 0, 0.465, 0.44, 0.45, 0, 0.25, 0.225, 0.265, 0
])

// The colours leave each row's fourth number free.
const DYE = TONES * 4 + 3
const FADE = TONES * 4 + 7
const TRIM = TONES * 4 + 11
export const POINTS = TONES * 4 + 15
const LIGHT = TONES * 4 + 19
export const RIBBONS = TONES * 4 + 23
const LINED = TONES * 4 + 27

export class Pose {
	readonly words = new Float32Array(POSE_WORDS)
	// Three rows for each bone: how it is turned and where it is.
	readonly pieces = this.words.subarray(0, 240)
	// Of an arm that is only drawn: how its line trembles, how much paper is round it, and where its bone is across and ahead.
	readonly line = this.words.subarray(240, 244)
	// Of a sheet: how far it is torn open, a 1, and the seconds its fire has burnt.
	readonly tear = this.words.subarray(264, 267)
	// What a dead body lies on.
	readonly plane = this.words.subarray(964, 968)
	readonly cloth: Readonly<Record<string, Float32Array<ArrayBuffer>>>
	readonly bandWords = new Float32Array(BAND_WORDS)
	readonly bands: readonly Float32Array<ArrayBuffer>[]
	// How many ribbons are drawn, strokes among them.
	readonly ribbons: number
	// His cloak, -1 for an enemy.
	colour = -1
	frost = 0
	ink = 0
	soaked = 0

	constructor(look: Look, options: {readonly stroked: boolean}) {
		this.words.set(CAST_TONES, TONES * 4)
		if (look === SENTINEL_LOOK || look === STALKER_LOOK) stoneDyes(this.words, TONES * 4)
		if (look === HERO_LOOK) {
			// His own stone, pale and warm in the shade too.
			this.words.set([0.86, 0.745, 0.585, 0, 0.745, 0.615, 0.475, 0, 0.43, 0.34, 0.31, 0], TONES * 4)
			// What he is wound of: blue-black, in the place of a stuff that only enemies wear.
			this.words.set([0.25, 0.235, 0.315, 0, 0.17, 0.155, 0.21, 0, 0.1, 0.085, 0.095, 0], (TONES + 11 * 3) * 4)
		}
		if (look === HALF_LOOK) ashDyes(this.words.subarray(TONES * 4), STUFFS)
		if (look === STALKER_LOOK) this.words[LINED] = 1
		// A kind with one cloth has the shaders' second one empty.
		this.words.set([CLOTH, 16, 7, 0], 65 * 4)
		const cursor = {at: CLOTH, nth: 64}
		this.cloth = Record.map(look.cuts, cut => {
			const at = cursor.at
			this.words.set([at, cut.cols, cut.rows, cut.closed ? 1 : 0], cursor.nth * 4)
			cursor.at += cut.cols * cut.rows
			cursor.nth += 1
			return this.words.subarray(at * 4, cursor.at * 4)
		})
		this.bands = Array.map(look.bands, (_, nth) =>
			this.bandWords.subarray(nth * KNOTS * 4, Number.increment(nth) * KNOTS * 4)
		)
		this.ribbons = options.stroked ? STROKED : look.bands.length
	}

	// Of the light in his chest, 0 to 1.
	get light() {
		return f32(this.words, LIGHT)
	}

	shine(light: number) {
		this.words[LIGHT] = light
	}

	fade(share: number) {
		this.words[FADE] = share
	}

	// Without a colour it is the painter's own cloth.
	dye() {
		const dyes = Option.getOrUndefined(Option.map(dyesOf(this.colour), all => all.cloth))
		this.words[DYE] = dyes?.main ?? 0
		this.words[TRIM] = Predicate.isUndefined(dyes)
			? 0
			: this.thread(dyes.trim, 65_536) + this.thread(dyes.trim, 256) + this.thread(dyes.trim, 1)
	}

	// One channel of the second dye, darker where it is wet and white where it froze.
	private thread(trim: number, place: number) {
		const channel = Math.floor(trim / place) % 256
		return place * Math.floor(channel * (1 - 0.41 * this.soaked) * (1 - 0.55 * this.frost) + 0.55 * this.frost * 241)
	}
}
