// What the Caged light sounds like: glass that is rubbed and iron bars, never cloth and boots (lab/hook/yard/cast/sound.js).
import {Array, MutableRef, Number, Schema, Tuple} from 'effect'

import {BARS, SR, TAU, fragments, jit, makeSvf, ringing, wave} from './tone.ts'
import type {Bars} from './tone.ts'

import {smaller} from '#rules/math.ts'

const GLASS: Bars = [
	[1, 0.5, 0.1],
	[2.32, 0.42, 0.08],
	[4.25, 0.24, 0.05]
]
const CLAW: Bars = [
	[1, 0.5, 0.01],
	[2.32, 0.4, 0.007]
]
const SECOND_CLAW: Bars = [
	[1, 0.4, 0.009],
	[2.32, 0.3, 0.006]
]
// The claws of his feet while he runs past, in seconds.
const RUNS = [0.4, 0.52, 0.635, 0.745, 0.85, 0.945] as const

export type CagedSound = typeof CagedSound.Type
export const CagedSound = Schema.Literals([
	'caged_broken',
	'caged_dash',
	'caged_dim',
	'caged_dim_back',
	'caged_out',
	'caged_pass',
	'caged_red',
	'caged_sink',
	'caged_swing',
	'caged_white',
	'land_cage',
	'land_cage_full',
	'land_cage_heavy',
	'step_claw'
])

function hum(t: number, rises: number, fades: number) {
	return t < 0 ? 0 : (1 - Math.exp(-t / rises)) * Math.exp(-t / fades)
}

function longer(bars: Bars, by: number) {
	return Array.map(bars, bar => Tuple.make(bar[0], bar[1], bar[2] * by))
}

// A tone that slides, with a second one just beside it: rubbed glass beats.
function rubbed() {
	const [a, b, c] = [MutableRef.make(0), MutableRef.make(0), MutableRef.make(0)]
	return (f: number, over = 2.32) => {
		a.current += (TAU * f) / SR
		b.current += (TAU * f * 1.011) / SR
		c.current += (TAU * f * over) / SR
		return Math.sin(a.current) * 0.42 + Math.sin(b.current) * 0.34 + Math.sin(c.current) * 0.3
	}
}

// A thump that falls from `high` above `low`.
function thump(low: number, high: number, falls: number) {
	const phase = MutableRef.make(0)
	return (t: number) => {
		phase.current += (TAU * (low + high * Math.exp(-t / falls))) / SR
		return Math.sin(phase.current)
	}
}

// The bars take it, the glass behind them splinters. Weight 0 is light, 1 heavy, 2 fully loaded.
function struck(variant: number, weight: number) {
	return wave(0.18 + weight * 0.11, 0.66 + weight * 0.09, 3101 + weight * 40 + variant * 997, r => {
		const f = (640 - weight * 85) * jit(r, 0.06)
		const splinters = fragments(r, 7 + weight * 6, 0.006, 0.07 + weight * 0.05, [2700, 5600], 0.007)
		const hit = makeSvf(1700 - weight * 260, 1.3)
		const mid = makeSvf(980 - weight * 130, 1.3)
		const bars = longer(BARS, 0.8 + weight * 0.55)
		const low = thump(64, 90, 0.02)
		return t =>
			low(t) * Math.exp(-t / (0.03 + weight * 0.03)) * (0.3 + weight * 0.16) +
			ringing(t, f, bars) * (0.8 + weight * 0.15) +
			splinters(t) * (0.32 - weight * 0.06) +
			hit.bp(r()) * Math.exp(-t / (0.012 + weight * 0.008)) * 1.5 +
			mid.bp(r()) * Math.exp(-t / (0.028 + weight * 0.034)) * (1.1 + weight * 0.2)
	})
}

// The light goes out as it is drawn: it sinks and comes back twice while he falls.
function dims(variant: number, seconds: number) {
	return wave(seconds, 0.52, 3401 + variant * 997, r => {
		const glass = rubbed()
		const gas = makeSvf(1500, 1.6)
		const by = jit(r, 0.04)
		return (t, u) =>
			(glass((1180 - 660 * u) * by) + gas.bpDyn(r(), 2300 - 1500 * u, 1.6) * 0.55) *
			smaller(1, t / 0.012) *
			(1 - 0.55 * u) *
			(0.55 + 0.45 * Math.cos(u * 4 * Math.PI)) *
			smaller(1, (1 - u) * 14)
	})
}

export const CAGED_SOUNDS: Record<CagedSound, (variant: number) => Float32Array<ArrayBuffer>> = {
	caged_broken: v =>
		wave(0.42, 0.72, 3351 + v * 997, r => {
			const splinters = fragments(r, 22, 0, 0.2, [2300, 6000], 0.011)
			const glass = rubbed()
			const hit = makeSvf(1500, 1.3)
			const f = 580 * jit(r, 0.05)
			return (t, u) =>
				hit.bp(r()) * Math.exp(-t / 0.024) * 1.5 +
				ringing(t, f) * 0.8 +
				splinters(t) * 0.4 +
				glass(900 - 420 * u) * hum(t - 0.03, 0.02, 0.12) * 0.6
		}),
	caged_dash: v =>
		wave(0.2, 0.52, 3281 + v * 997, r => {
			const bars = fragments(r, 11, 0, 0.13, [800, 2500], 0.013)
			const air = makeSvf(1100, 1.3)
			return (t, u) => bars(t) * 0.6 + air.bpDyn(r(), 1700 - 900 * u, 1.3) * hum(t, 0.01, 0.06) * 0.8
		}),
	caged_dim: v => dims(v, 0.9),
	caged_dim_back: v => dims(v, 0.55),
	// The cage meets the ground: three falls, the last pieces of glass, nothing after.
	caged_out: v =>
		wave(0.62, 0.74, 3451 + v * 997, r => {
			const f = 470 * jit(r, 0.05)
			const falls = [
				{at: 0, gain: 1},
				{at: 0.085 + r() * 0.01, gain: 0.5},
				{at: 0.15 + r() * 0.012, gain: 0.28}
			] as const
			const splinters = fragments(r, 26, 0.01, 0.36, [2400, 6200], 0.01)
			const hit = makeSvf(1250, 1.2)
			const bars = longer(BARS, 1.5)
			const low = thump(46, 80, 0.03)
			return t => {
				const sum = {knock: 0, rings: 0}
				Array.forEach(falls, (fall, nth) => {
					const x = t - fall.at
					if (x <= 0) return
					sum.rings += ringing(x, f * (1 + nth * 0.13), bars) * fall.gain
					sum.knock += Math.exp(-x / 0.026) * fall.gain
				})
				return sum.rings * 0.8 + hit.bp(r()) * sum.knock * 1.5 + splinters(t) * 0.4 + low(t) * Math.exp(-t / 0.09) * 0.5
			}
		}),
	// His glass wakes at once, climbs while the sword grates over the stone, and is highest as the edge comes.
	caged_pass: v =>
		wave(1.04, 0.6, 3001 + v * 997, r => {
			const glass = rubbed()
			const drag = makeSvf(2600, 2.4)
			const bars = fragments(r, 5, 0, 0.07, [900, 2300], 0.02)
			const by = jit(r, 0.03)
			const claws = Array.map(RUNS, at => at + r() * 0.008)
			const stick = MutableRef.make(0)
			return (t, u) => {
				stick.current += (r() - stick.current) * 0.02
				const steps = MutableRef.make(0)
				for (const claw of claws) steps.current += ringing(t - claw, 1700 * by, CLAW)
				const up = u * u
				const on = smaller(1, t / 0.014) * smaller(1, (1 - u) * 28) * (0.5 + 0.75 * u)
				const shake = 1 - (0.3 + 0.2 * u) * (0.5 + 0.5 * Math.sin(TAU * (8 * t + 7 * t * t)))
				return (
					(glass((800 + 560 * up) * by) * (0.5 + 0.75 * u) * shake +
						drag.bpDyn(r(), 2300 + 1500 * up, 2.4) * (0.28 + 5 * Math.abs(stick.current)) * (0.35 + 0.9 * u) +
						bars(t) * 0.4 +
						steps.current * 0.5) *
					on
				)
			}
		}),
	caged_red: v =>
		wave(0.36, 0.68, 3181 + v * 997, r => {
			const glass = rubbed()
			const saw = makeSvf(900, 3.5)
			const by = jit(r, 0.03)
			return (t, u) =>
				(Math.tanh(glass((760 + 150 * u) * by, 2.9) * 2) * 0.75 + saw.bpDyn(r(), 700 + 500 * u, 3.5) * 0.5) *
				(0.55 + 0.45 * Math.sin(TAU * 27 * t)) *
				hum(t, 0.006, 0.22)
		}),
	// The low circle: the same glass, but it sinks, and the blade is laid on the stone.
	caged_sink: v =>
		wave(0.56, 0.44, 3051 + v * 997, r => {
			const glass = rubbed()
			const lay = makeSvf(1900, 2.2)
			const creak = makeSvf(700, 5)
			const by = jit(r, 0.03)
			return (t, u) =>
				(glass((1080 - 560 * Math.sqrt(u)) * by, 1.5) * 0.8 +
					creak.bpDyn(r(), 620 + 260 * Math.sin(t * 31), 5) * 1.1 +
					lay.bp(r()) * (0.2 + 0.7 * u)) *
				smaller(1, t / 0.012) *
				smaller(1, (1 - u) * 5)
		}),
	caged_swing: v =>
		wave(0.24, 0.5, 3201 + v * 997, r => {
			const air = makeSvf(1200, 1.4)
			const edge = makeSvf(2900, 9)
			const by = jit(r, 0.06)
			return (_, u) => {
				const swell = Number.max(0, Math.sin(Math.PI * u ** 0.7)) ** 1.6
				const noise = r()
				return (
					(air.bpDyn(noise, (700 + 1100 * swell) * by, 1.4) * 1.1 +
						edge.bpDyn(noise, (2000 + 1500 * swell) * by, 9) * 0.45) *
					swell
				)
			}
		}),
	caged_white: v =>
		wave(0.4, 0.6, 3151 + v * 997, r => {
			const f = 1420 * jit(r, 0.03)
			const knock = makeSvf(3300, 2)
			return t => ringing(t, f, GLASS) + ringing(t, f * 1.012, GLASS) * 0.7 + knock.bp(r()) * Math.exp(-t / 0.004) * 0.8
		}),
	land_cage: v => struck(v, 0),
	land_cage_full: v => struck(v, 2),
	land_cage_heavy: v => struck(v, 1),
	step_claw: v =>
		wave(0.085, 0.3, 3251 + v * 997, r => {
			const f = 1500 * jit(r, 0.1)
			const knock = makeSvf(2700, 2)
			const gap = 0.014 + r() * 0.004
			const cage = fragments(r, 3, 0.01, 0.04, [1900, 3600], 0.008)
			return t =>
				ringing(t, f, CLAW) +
				ringing(t - gap, f * 1.13, SECOND_CLAW) +
				knock.bp(r()) * Math.exp(-t / 0.004) * 0.8 +
				cage(t) * 0.3
		})
}
