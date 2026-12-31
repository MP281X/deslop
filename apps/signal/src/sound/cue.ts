// What the land and its music play, each a whole gesture. The beat and the two reflections never depend on when the main
// thread paints again.
import {Array, Number, Record, Schema} from 'effect'

import {TAU, makeSvf, prng} from './tone.ts'
import type {Sounds} from './tone.ts'

import {f32, forRange, smaller} from '#rules/math.ts'

const RATE = 22_050
type Paint = (at: number, seconds: number, wave: (t: number) => number) => void

function cue(seconds: number, make: (paint: Paint, variant: number) => void) {
	return (variant: number) => {
		const samples = new Float32Array(Math.floor(seconds * RATE))
		make((at, long, wave) => {
			const start = Number.round(at * RATE, 0)
			const end = smaller(samples.length, start + Math.floor(long * RATE))
			forRange(start, end, i => {
				samples[i] = f32(samples, i) + wave((i - start) / RATE) * smaller(1, (end - i) / 220)
			})
		}, variant)
		return {rate: RATE, samples}
	}
}

// The body under a contact, and what the place throws back: stone rings a while, open air hardly answers.
function impact(
	seconds: number,
	echo: {readonly at: number; readonly fades: number; readonly long: number; readonly rings: number}
) {
	return cue(seconds, paint => {
		const noise = prng(831)
		const air = makeSvf(1600, 0.7, RATE)
		paint(0, 0.1, t => 0.25 * Math.sin(TAU * (61 * t + 1.4 * (1 - Math.exp(-62 * t)))) * Math.exp(-34 * t))
		paint(echo.at, echo.long, t => {
			const reflection = Math.sin(TAU * 409 * t) + 0.62 * Math.sin(TAU * 673 * t)
			return (0.11 * air.bp(noise()) + echo.rings * reflection) * Math.exp(-echo.fades * t)
		})
	})
}

function bow(pitch: number, t: number) {
	const phase = TAU * pitch * t + 0.12 * Math.sin(32 * t)
	return Math.sin(phase) + 0.42 * Math.sin(phase * 2.004) + 0.21 * Math.sin(phase * 3)
}

// A few plucked notes, in half tones above the root of this variant.
function phrase(seconds: number, notes: readonly number[]) {
	return cue(seconds, (paint, variant) => {
		const root = 196 * 2 ** ((variant * 5) / 12)
		paint(0, seconds, t => 0.058 * bow(root / 2, t) * Math.sin((Math.PI * t) / seconds) ** 2)
		Array.forEach(notes, (note, i) => {
			paint(i * 1.14 + (i === 2 ? 0.35 : 0), 3.8, t => {
				const a = TAU * root * 2 ** (note / 12) * t
				const partials = 0.42 * Math.sin(2.003 * a) * Math.exp(-2 * t) + 0.2 * Math.sin(3.011 * a) * Math.exp(-5 * t)
				return 0.2 * (Math.sin(a) + partials) * Math.exp(-1.35 * t) * smaller(1, t * 120)
			})
		})
	})
}

export const PHRASES = {
	discovery: phrase(6, [12, 19, 21]),
	release: phrase(8, [7, 4, 0, -5]),
	vista: phrase(7, [0, 7, 16, 14])
} satisfies Sounds
export type Phrase = typeof Phrase.Type
export const Phrase = Schema.Literals(Record.keys(PHRASES))

export const CUE_SOUNDS = {
	...PHRASES,
	bird: cue(0.85, paint => {
		for (const chirp of [
			{at: 0, pitch: 2400},
			{at: 0.19, pitch: 3100},
			{at: 0.53, pitch: 3100}
		]) {
			paint(chirp.at, 0.155, t => {
				const phase = TAU * (chirp.pitch * t - 2800 * t * t + 0.25 * Math.sin(79 * t))
				return 0.19 * Math.sin(phase) * Math.sin((Math.PI * t) / 0.155) ** 2
			})
		}
	}),
	masonry: impact(0.21, {at: 0.026, fades: 23, long: 0.18, rings: 0.051}),
	openAir: impact(0.11, {at: 0.013, fades: 55, long: 0.08, rings: 0}),
	// The fight with a boss: a bowed bass, and a drum on all but the second beat of four.
	ring: cue(8, paint => {
		const noise = prng(934)
		Array.forEach([73.42, 73.42, 73.42, 110, 65.41, 65.41, 65.41, 110], (pitch, i) => {
			for (const beat of [i, i + 8]) paint(beat / 2, 0.5, t => 0.105 * bow(pitch, t) * Math.sin(TAU * t) ** 2)
		})
		for (const beat of Array.range(0, 15)) {
			const loud = [0.19, 0, 0.085, 0.085][beat % 4] ?? 0
			if (loud > 0) {
				paint(
					beat / 2,
					0.31,
					t => loud * (Math.sin(TAU * (54 * t + 1.2 * (1 - Math.exp(-55 * t)))) + 0.27 * noise()) * Math.exp(-17 * t)
				)
			}
		}
	})
} satisfies Sounds
