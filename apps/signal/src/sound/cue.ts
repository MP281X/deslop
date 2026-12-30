// Render a whole gesture on the bank worker. The beat and the two
// reflections never depend on when the main thread paints again.
import {Array, Number, Schema} from 'effect'

import {makeSvf, prng, TAU} from './tone.ts'

import {f32, forRange, smaller} from '#rules/math.ts'

const RATE = 22_050
const LENGTH: Record<Cue, number> = {
	bird: 0.85,
	discovery: 6,
	masonry: 0.21,
	openAir: 0.11,
	release: 8,
	ring: 8,
	vista: 7
}
const PHRASES = {discovery: [12, 19, 21], release: [7, 4, 0, -5], vista: [0, 7, 16, 14]} as const
export type Cue = typeof Cue.Type
export const Cue = Schema.Literals(['openAir', 'masonry', 'bird', 'vista', 'discovery', 'release', 'ring'])
type Wave = (t: number) => number

function paint(samples: Float32Array, at: number, duration: number, wave: Wave) {
	const start = Number.round(at * RATE, 0)
	const end = smaller(samples.length, start + Math.floor(duration * RATE))
	forRange(start, end, i => {
		const t = (i - start) / RATE
		const out = samples
		out[i] = f32(samples, i) + wave(t) * smaller(1, (end - i) / 220)
	})
}

function impact(samples: Float32Array, kind: Cue) {
	const stone = kind === 'masonry'
	const noise = prng(831)
	const air = makeSvf(1600, 0.7, RATE)
	paint(samples, 0, 0.1, t => 0.25 * Math.sin(TAU * (61 * t + 1.4 * (1 - Math.exp(-62 * t)))) * Math.exp(-34 * t))
	paint(samples, stone ? 0.026 : 0.013, stone ? 0.18 : 0.08, t => {
		const reflection = stone ? Math.sin(TAU * 409 * t) + 0.62 * Math.sin(TAU * 673 * t) : 0
		return (0.11 * air.bp(noise()) + 0.051 * reflection) * Math.exp(-(stone ? 23 : 55) * t)
	})
}

function bow(pitch: number, t: number) {
	const phase = TAU * pitch * t + 0.12 * Math.sin(32 * t)
	return Math.sin(phase) + 0.42 * Math.sin(phase * 2.004) + 0.21 * Math.sin(phase * 3)
}

export function renderCue(kind: Cue, variant: number) {
	const duration = LENGTH[kind]
	const samples = new Float32Array(Math.floor(duration * RATE))
	if (kind === 'masonry' || kind === 'openAir') {
		impact(samples, kind)
	} else if (kind === 'ring') {
		const noise = prng(934)
		forRange(0, 16, i => {
			const bass = i % 8 < 4 ? 73.42 : 65.41
			const pitch = i % 4 === 3 ? 110 : bass
			paint(samples, i / 2, 0.5, t => 0.105 * bow(pitch, t) * Math.sin(TAU * t) ** 2)
			if (i % 4 !== 1) {
				paint(
					samples,
					i / 2,
					0.31,
					t =>
						(i % 4 === 0 ? 0.19 : 0.085) *
						(Math.sin(TAU * (54 * t + 1.2 * (1 - Math.exp(-55 * t)))) + 0.27 * noise()) *
						Math.exp(-17 * t)
				)
			}
		})
	} else if (kind === 'bird') {
		for (const at of [0, 0.19, 0.53]) {
			const pitch = at === 0 ? 2400 : 3100
			paint(
				samples,
				at,
				0.155,
				t =>
					0.19 *
					Math.sin(TAU * (pitch * t - 2800 * t * t + 0.25 * Math.sin(79 * t))) *
					Math.sin((Math.PI * t) / 0.155) ** 2
			)
		}
	} else {
		const root = 196 * 2 ** ((variant * 5) / 12)
		paint(samples, 0, duration, t => 0.058 * bow(root / 2, t) * Math.sin((Math.PI * t) / duration) ** 2)
		Array.forEach(PHRASES[kind], (note, i) => {
			const pitch = root * 2 ** (note / 12)
			paint(samples, i * 1.14 + (i === 2 ? 0.35 : 0), 3.8, t => {
				const a = TAU * pitch * t
				return (
					0.2 *
					(Math.sin(a) + 0.42 * Math.sin(2.003 * a) * Math.exp(-2 * t) + 0.2 * Math.sin(3.011 * a) * Math.exp(-5 * t)) *
					Math.exp(-1.35 * t) *
					Number.min(1, t * 120)
				)
			})
		})
	}
	return {rate: RATE, samples}
}
