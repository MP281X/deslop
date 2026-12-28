// What Half drawn sounds like: red iron on one side, a pencil on rough paper on the other (lab/hook/yard/cast/sound.js).
import {Array, MutableRef, Number, Option, Schema, Tuple, pipe} from 'effect'

import {BARS, SR, TAU, fragments, hum, jit, longer, makeSvf, ringing, thump, wave} from './tone.ts'
import type {Bars} from './tone.ts'

import {clamp, smaller} from '#rules/math.ts'

const TREAD: Bars = [
	[1, 0.55, 0.035],
	[1.58, 0.35, 0.022],
	[2.74, 0.2, 0.012]
]
const TOOTH: Bars = [
	[1, 0.7, 0.02],
	[1.58, 0.5, 0.014],
	[2.74, 0.3, 0.008]
]
const SNAP: Bars = [
	[1, 0.7, 0.009],
	[2.76, 0.4, 0.005]
]
// When the first strokes of the arm begin and end; after the last it is one long line.
const STROKES = [
	[0, 0.2],
	[0.2, 0.37],
	[0.37, 0.51],
	[0.51, 0.62]
] as const
const LONG = 0.62
// Seconds at which the paper goes round him once more.
const TWISTS = [0, 0.07, 0.125, 0.17] as const

export type HalfSound = typeof HalfSound.Type
export const HalfSound = Schema.Literals([
	'half_broken',
	'half_claw',
	'half_dash',
	'half_die',
	'half_grasp',
	'half_rake',
	'half_reach',
	'half_red',
	'half_snap',
	'land_paper',
	'land_paper_full',
	'land_paper_heavy',
	'land_red',
	'land_red_full',
	'land_red_heavy',
	'step_iron',
	'step_pencil'
])

function arch(u: number) {
	return Number.max(0, Math.sin(Math.PI * u))
}

// A pencil on rough paper, as hard as it is pressed.
function scratch(r: () => number, f: number) {
	const low = makeSvf(f, 2)
	const high = makeSvf(f * 2.1, 1.6)
	const grain = MutableRef.make(0)
	return (press: number, speed = 1) => {
		grain.current += (r() - grain.current) * 0.16
		const noise = r() * (0.35 + 2.2 * Math.abs(grain.current))
		return (low.bpDyn(noise, f * speed, 2) + high.bpDyn(noise, f * 2.1 * speed, 1.6) * 0.6) * press
	}
}

// Weight 0 is light, 1 heavy, 2 fully loaded.
function iron(variant: number, weight: number) {
	return wave(0.2 + weight * 0.12, 0.66 + weight * 0.09, 4101 + weight * 40 + variant * 997, r => {
		const f = (505 - weight * 60) * jit(r, 0.05)
		const hit = makeSvf(1150, 1.2)
		const rust = makeSvf(2100, 1.4)
		const low = thump(50, 100, 0.022)
		const plate: Bars = [
			[1, 0.7, 0.042 + weight * 0.034],
			[1.58, 0.5 + weight * 0.1, 0.032 + weight * 0.026],
			[2.74, 0.3, 0.02 + weight * 0.014]
		]
		return t =>
			ringing(t, f, plate) +
			hit.bp(r()) * Math.exp(-t / (0.022 + weight * 0.012)) * 1.5 +
			rust.bp(r()) * hum(t - 0.02, 0.004, 0.04 + weight * 0.02) * 0.5 +
			low(t) * Math.exp(-t / (0.05 + weight * 0.03)) * 0.6
	})
}

function paper(variant: number, weight: number) {
	return wave(0.17 + weight * 0.07, 0.68 + weight * 0.06, 4301 + weight * 40 + variant * 997, r => {
		const tear = makeSvf((2500 - weight * 300) * jit(r, 0.07), 1)
		const low = makeSvf(900 - weight * 110, 1.2)
		const crack = fragments(r, 9 + weight * 6, 0, 0.06 + weight * 0.05, [1500, 3600], 0.0028)
		return t => {
			const noise = r()
			const jag = 0.45 + 0.55 * Math.abs(Math.sin(t * 410 + variant) * Math.sin(t * 173))
			return (
				tear.bp(noise) * jag * hum(t, 0.001, 0.04 + weight * 0.03) * 1.7 +
				low.bp(noise) * Math.exp(-t / (0.03 + weight * 0.025)) * 1.5 +
				crack(t) * 0.55
			)
		}
	})
}

// How hard and how fast the pencil goes at a moment of the arm's drawing.
function stroke(t: number, u: number) {
	const [from, to] = pipe(
		STROKES,
		Array.findFirst(one => t < one[1]),
		Option.getOrElse(() => Tuple.make(LONG, 1))
	)
	const x = (t - from) / (to - from)
	const long = smaller(1, (t - LONG) / 0.03) * (0.8 + 0.5 * x) * smaller(1, (1 - u) * 25)
	const short = x < 0.72 ? arch(x / 0.72) ** 0.6 : 0
	return {press: t < LONG ? short : long, speed: 0.75 + 0.7 * x}
}

export const HALF_SOUNDS: Record<HalfSound, (variant: number) => Float32Array<ArrayBuffer>> = {
	half_broken: v =>
		wave(0.44, 0.76, 4351 + v * 997, r => {
			const f = 430 * jit(r, 0.05)
			const hit = makeSvf(1100, 1.2)
			const line = scratch(r, 2300)
			const low = thump(44, 80, 0.03)
			return t =>
				ringing(t, f) * 0.8 +
				ringing(t - 0.1, f * 0.86) * 0.7 +
				hit.bp(r()) * (Math.exp(-t / 0.03) + hum(t - 0.1, 0.002, 0.05)) * 1.4 +
				line(hum(t - 0.04, 0.02, 0.12)) * 0.4 +
				low(t) * Math.exp(-t / 0.1) * 0.5
		}),
	// The claw is drawn back: plates grind over each other, tooth by tooth, slower and lower.
	half_claw: v =>
		wave(1, 0.7, 4051 + v * 997, r => {
			const grind = makeSvf(700, 2.6)
			const by = jit(r, 0.03)
			const teeth = Array.map(
				Array.range(0, 8),
				nth => (0.07 * Number.decrement(1.12 ** nth)) / 0.12 + Math.abs(r()) * 0.008
			)
			const phase = MutableRef.make(0)
			return (t, u) => {
				const clicks = MutableRef.make(0)
				Array.forEach(teeth, (tooth, nth) => {
					clicks.current += ringing(t - tooth, (610 - 14 * nth) * by, TOOTH)
				})
				phase.current += (TAU * (250 - 90 * u) * by) / SR
				return (
					(clicks.current * (0.6 + 0.5 * u) +
						grind.bpDyn(r(), 1150 - 480 * u, 2.6) * (0.3 + 0.8 * u) * (0.6 + 0.4 * Math.sin(TAU * 23 * t)) +
						Math.tanh(Math.sin(phase.current) * 4) * 0.2 * (0.4 + u)) *
					smaller(1, t / 0.008) *
					smaller(1, (1 - u) * 20) *
					(0.6 + 0.5 * u)
				)
			}
		}),
	half_dash: v =>
		wave(0.22, 0.55, 4211 + v * 997, r => {
			const line = scratch(r, 1900)
			const air = makeSvf(700, 1.3)
			const f = 520 * jit(r, 0.06)
			return (t, u) =>
				line(hum(t, 0.012, 0.06), 1.3 - 0.5 * u) * 0.8 + air.bp(r()) * hum(t, 0.01, 0.06) + ringing(t, f) * 0.4
		}),
	// Iron down first, then the paper lies down over it and the pencil runs out.
	half_die: v =>
		wave(0.86, 0.76, 4401 + v * 997, r => {
			const f = 390 * jit(r, 0.05)
			const hit = makeSvf(950, 1.1)
			const line = scratch(r, 2000)
			const sheet = makeSvf(1300, 0.9)
			const bars = longer(BARS, 1.6)
			const low = thump(40, 85, 0.035)
			return (t, u) =>
				(ringing(t, f, bars) + ringing(t - 0.12, f * 1.17, bars) * 0.6) * 0.8 +
				hit.bp(r()) * (Math.exp(-t / 0.04) + hum(t - 0.12, 0.002, 0.04) * 0.7) * 1.5 +
				sheet.bp(r()) * arch(clamp((t - 0.16) / 0.42)) ** 1.3 * (0.6 + 0.4 * Math.sin(t * 97)) * 0.8 +
				line(t > 0.5 ? (1 - (t - 0.5) / 0.36) ** 1.4 * smaller(1, (t - 0.5) / 0.02) : 0, 1.2 - 0.5 * u) * 0.5 +
				low(t) * Math.exp(-t / 0.13) * 0.55
		}),
	// The lines turn to paper round him, twist by twist, and hold.
	half_grasp: v =>
		wave(0.34, 0.52, 4501 + v * 997, r => {
			const wrap = makeSvf(1500, 1.4)
			const creak = makeSvf(820, 7)
			const knock = makeSvf(1900, 1.4)
			return (t, u) =>
				wrap.bp(r()) * Number.sumAll(Array.map(TWISTS, at => hum(t - at, 0.002, 0.03))) * 1.3 +
				creak.bpDyn(r(), 620 + 700 * u, 7) * arch(u) * 1.5 +
				knock.bp(r()) * Math.exp(-t / 0.006) * 1.4
		}),
	half_rake: v =>
		wave(0.36, 0.64, 4111 + v * 997, r => {
			const low = makeSvf(600, 1.1)
			const high = makeSvf(1200, 3)
			const by = jit(r, 0.05)
			const plates = fragments(r, 14, 0.02, 0.26, [480, 1300], 0.016)
			return (t, u) => {
				const swell = arch(u ** 0.66) ** 1.4
				const noise = r()
				return (
					(low.bpDyn(noise, (380 + 620 * swell) * by, 1.1) * 1.4 +
						high.bpDyn(noise, (900 + 600 * swell) * by, 3) * (0.6 + 0.4 * Math.sin(TAU * 58 * t)) * 0.8 +
						plates(t) * 0.9) *
					swell
				)
			}
		}),
	// The drawn arm: strokes that come closer together, then one long line as it reaches.
	half_reach: v =>
		wave(1, 0.56, 4151 + v * 997, r => {
			const line = scratch(r, 2100 * jit(r, 0.05))
			return (t, u) => {
				const now = stroke(t, u)
				return line(now.press, now.speed)
			}
		}),
	half_red: v =>
		wave(0.34, 0.7, 4081 + v * 997, r => {
			const saw = makeSvf(700, 3)
			const by = jit(r, 0.03)
			const phase = MutableRef.make(0)
			return (t, u) => {
				phase.current += (TAU * (330 + 190 * u) * by) / SR
				return (
					(Math.tanh((Math.sin(phase.current) + Math.sin(phase.current * 1.06)) * 2.4) * 0.6 +
						saw.bpDyn(r(), 750 + 700 * u, 3) * 1.1) *
					hum(t, 0.006, 0.2)
				)
			}
		}),
	half_snap: v =>
		wave(0.2, 0.7, 4181 + v * 997, r => {
			const knock = makeSvf(2300, 1.5)
			const tear = makeSvf(1500, 1.1)
			const crack = fragments(r, 8, 0.01, 0.12, [1700, 3800], 0.003)
			const f = 1150 * jit(r, 0.05)
			return t =>
				ringing(t, f, SNAP) +
				knock.bp(r()) * Math.exp(-t / 0.005) * 1.6 +
				tear.bp(r()) * hum(t - 0.012, 0.002, 0.045) * 1.2 +
				crack(t) * 0.5
		}),
	land_paper: v => paper(v, 0),
	land_paper_full: v => paper(v, 2),
	land_paper_heavy: v => paper(v, 1),
	land_red: v => iron(v, 0),
	land_red_full: v => iron(v, 2),
	land_red_heavy: v => iron(v, 1),
	step_iron: v =>
		wave(0.17, 0.46, 4001 + v * 997, r => {
			const f = 560 * jit(r, 0.06)
			const knock = makeSvf(1150, 1.2)
			const low = thump(48, 70, 0.02)
			return t => low(t) * Math.exp(-t / 0.05) * 0.6 + ringing(t, f, TREAD) + knock.bp(r()) * Math.exp(-t / 0.018) * 1.2
		}),
	step_pencil: v =>
		wave(0.09, 0.27, 4031 + v * 997, r => {
			const line = scratch(r, 2700 * jit(r, 0.1))
			return (_, u) => line(arch(u) ** 0.8, 0.85 + 0.4 * u)
		})
}
