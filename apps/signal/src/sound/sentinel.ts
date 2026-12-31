// What the Falls Sentinel sounds like: five metres of broken limestone round old ironwork, and the waterfall that runs
// through both.
import {Array, MutableRef, Number, Schema} from 'effect'

import {SR, TAU, flare, fragments, glint, hum, jit, makeSvf, ringing, rise, scratch, thump, wave} from './tone.ts'
import type {Bars} from './tone.ts'

import {smaller} from '#rules/math.ts'

// Limestone is dull: it knocks and is gone.
const LIMESTONE: Bars = [
	[1, 0.9, 0.05],
	[1.63, 0.6, 0.034],
	[2.41, 0.4, 0.02],
	[3.9, 0.2, 0.011]
]
// The arm is one long bar, and keeps ringing.
const IRONWORK: Bars = [
	[1, 0.5, 0.17],
	[2.76, 0.42, 0.11],
	[5.4, 0.22, 0.05]
]
const RIVET: Bars = [
	[1, 0.7, 0.05],
	[2.76, 0.4, 0.024]
]
// Seconds at which water falls from him before he lifts his foot. The next one never comes.
const DRIPS = [0, 0.13, 0.26] as const
// What comes down as he dies: when, how low and how hard.
const FALLS = [
	{at: 0.42, by: 1, gain: 0.7},
	{at: 0.61, by: 0.82, gain: 0.85},
	{at: 0.86, by: 0.64, gain: 1.1}
] as const

export type SentinelSound = typeof SentinelSound.Type
export const SentinelSound = Schema.Literals([
	'land_limestone',
	'land_limestone_full',
	'land_limestone_heavy',
	'sentinel_breakwater',
	'sentinel_broken',
	'sentinel_die',
	'sentinel_rip',
	'sentinel_rivet',
	'sentinel_slam',
	'sentinel_sluice',
	'sentinel_step',
	'sentinel_swing',
	'sentinel_weight'
])

function drip(t: number, f: number) {
	return t < 0 ? 0 : Math.sin(TAU * (f + 5200 * t) * t) * hum(t, 0.0015, 0.017)
}

// Iron that bends: two edges just beside each other, rough where they catch.
function strain() {
	const phase = MutableRef.make(0)
	return (f: number) => {
		phase.current += (TAU * f) / SR
		return Math.tanh((Math.sin(phase.current) + Math.sin(phase.current * 1.035)) * 1.8)
	}
}

// Weight 0 is light, 1 heavy, 2 fully loaded.
function limestone(variant: number, weight: number) {
	return wave(0.19 + weight * 0.12, 0.67 + weight * 0.08, 8101 + weight * 40 + variant * 997, r => {
		const f = (410 - weight * 60) * jit(r, 0.07)
		const crack = makeSvf(1500 - weight * 220, 1.2)
		const dust = makeSvf(2500, 0.9)
		const chips = fragments(r, 6 + weight * 9, 0.012, 0.09 + weight * 0.09, [1100, 3200], 0.005)
		const low = thump(48, 95, 0.022)
		return t =>
			ringing(t, f, LIMESTONE) +
			crack.bp(r()) * Math.exp(-t / (0.013 + weight * 0.01)) * 1.7 +
			dust.bp(r()) * hum(t - 0.015, 0.006, 0.035 + weight * 0.025) * 0.6 +
			chips(t) * 0.4 +
			ringing(t - 0.012, f * 1.9, IRONWORK) * weight * 0.22 +
			low(t) * Math.exp(-t / (0.045 + weight * 0.035)) * 0.7
	})
}

export const SENTINEL_SOUNDS: Record<SentinelSound, (variant: number) => Float32Array<ArrayBuffer>> = {
	land_limestone: v => limestone(v, 0),
	land_limestone_full: v => limestone(v, 2),
	land_limestone_heavy: v => limestone(v, 1),
	// The channels in him fill: the rush climbs, and the bubbles crowd together as they run out of room.
	sentinel_breakwater: v =>
		wave(0.9, 0.62, 8301 + v * 997, r => {
			const rush = makeSvf(500, 1.1)
			const spray = makeSvf(2600, 1)
			const by = jit(r, 0.04)
			const bubbles = Array.makeBy(20, nth => ({at: 0.84 * Math.sqrt(nth / 20), f: (330 + 34 * nth) * jit(r, 0.12)}))
			return (t, u) => {
				const noise = r()
				const boils = MutableRef.make(0)
				for (const one of bubbles) if (t < one.at + 0.12) boils.current += drip(t - one.at, one.f)
				return (
					flare(t) * 0.8 +
					rush.bpDyn(noise, (320 + 1150 * u * u) * by, 1.1) * (0.25 + 1.5 * u * u) * smaller(1, t / 0.05) +
					spray.bp(noise) * u ** 4 * 0.9 +
					boils.current * (0.35 + 0.4 * u)
				)
			}
		}),
	sentinel_broken: v =>
		wave(0.62, 0.8, 8341 + v * 997, r => {
			const f = 330 * jit(r, 0.05)
			const split = makeSvf(1150, 1.1)
			const stones = fragments(r, 22, 0.06, 0.5, [500, 2400], 0.008)
			const low = thump(40, 90, 0.03)
			return t =>
				ringing(t, f, LIMESTONE) +
				ringing(t, f * 1.37, IRONWORK) * 0.7 +
				ringing(t - 0.13, f * 1.16, IRONWORK) * 0.5 +
				split.bp(r()) * (Math.exp(-t / 0.028) + hum(t - 0.13, 0.002, 0.05) * 0.7) * 1.6 +
				stones(t) * 0.45 +
				low(t) * Math.exp(-t / 0.12) * 0.8
		}),
	// The iron gives way with a groan, he comes down in three pieces, and the last of the water runs out.
	sentinel_die: v =>
		wave(1.6, 0.86, 8381 + v * 997, r => {
			const iron = strain()
			const f = 300 * jit(r, 0.05)
			const crash = makeSvf(900, 1)
			const water = makeSvf(1500, 0.9)
			const stones = fragments(r, 30, 0.45, 1.3, [420, 2300], 0.008)
			const low = thump(33, 14, 0.3)
			return t => {
				const sum = {knock: 0, rings: 0}
				for (const fall of FALLS) {
					const x = t - fall.at
					if (x > 0) {
						sum.rings +=
							(ringing(x, f * fall.by, LIMESTONE) + ringing(x, f * fall.by * 1.44, IRONWORK) * 0.4) * fall.gain
						sum.knock += Math.exp(-x / 0.06) * fall.gain
					}
				}
				return (
					iron(280 - 210 * rise(t, 0, 0.5)) * smaller(1, t / 0.03) * (1 - rise(t, 0.36, 0.52)) * 0.5 +
					sum.rings +
					(crash.bp(r()) * 1.6 + low(t) * 0.9) * sum.knock +
					stones(t) * 0.45 +
					water.bpDyn(r(), 1900 - 850 * t, 0.9) * hum(t - 0.86, 0.09, 0.24) * 0.9
				)
			}
		}),
	// Iron pulled until it must let go: it climbs, catches ever faster, and its rivets begin to jump.
	sentinel_rip: v =>
		wave(0.75, 0.6, 8421 + v * 997, r => {
			const iron = strain()
			const body = makeSvf(900, 3)
			const by = jit(r, 0.03)
			const jumps = fragments(r, 7, 0.42, 0.74, [1900, 3400], 0.012)
			return (t, u) => {
				const catches = 0.5 + 0.5 * Math.sin(TAU * (9 + 16 * u) * t)
				return (
					flare(t) * 0.75 +
					(iron((170 + 430 * u ** 1.6) * by) * 0.5 +
						body.bpDyn(r(), (650 + 1500 * u * u) * by, 3) * (0.4 + 0.6 * catches) * 0.8) *
						(0.3 + 0.8 * u) *
						smaller(1, t / 0.012) +
					jumps(t) * 0.5
				)
			}
		}),
	// Two ticks as far apart as the second is from the knuckles.
	sentinel_rivet: v =>
		wave(0.6, 0.58, 8461 + v * 997, r => {
			const f = 1180 * jit(r, 0.03)
			const knock = makeSvf(2900, 1.8)
			const slide = makeSvf(1100, 2.4)
			return t =>
				glint(t) * 0.7 +
				ringing(t, f, RIVET) +
				ringing(t - 0.3, f * 1.12, RIVET) * 1.1 +
				knock.bp(r()) * (Math.exp(-t / 0.004) + hum(t - 0.3, 0.0005, 0.004)) * 1.2 +
				slide.bpDyn(r(), 700 + 1500 * rise(t, 0.36, 0.6), 2.4) * rise(t, 0.36, 0.6) ** 2 * 0.45
		}),
	// He comes down: the bed of the fall cracks, stones jump and the water is thrown out.
	sentinel_slam: v =>
		wave(0.85, 0.88, 8501 + v * 997, r => {
			const deep = thump(33, 105, 0.04)
			const f = 190 * jit(r, 0.05)
			const split = makeSvf(880, 1.1)
			const splash = makeSvf(2300, 0.8)
			const stones = fragments(r, 24, 0.06, 0.6, [450, 2400], 0.007)
			return (t, u) =>
				deep(t) * Math.exp(-t / 0.17) * 1.4 +
				ringing(t, f, LIMESTONE) * 1.1 +
				split.bp(r()) * Math.exp(-t / 0.045) * 2 +
				splash.bpDyn(r(), 2700 - 1700 * u, 0.8) * hum(t - 0.03, 0.03, 0.17) * 1.1 +
				stones(t) * 0.45
		}),
	// The great arm dragged over the stone, lower as it gathers.
	sentinel_sluice: v =>
		wave(0.675, 0.66, 8541 + v * 997, r => {
			const drag = scratch(r, 560 * jit(r, 0.05))
			const iron = strain()
			const grit = fragments(r, 16, 0.04, 0.66, [700, 1900], 0.009)
			return (t, u) =>
				flare(t) * 0.8 +
				(drag(0.9, 1.25 - 0.5 * u) * (0.75 + 0.25 * Math.sin(TAU * 21 * t)) + iron(128 - 46 * u) * 0.3) *
					(0.35 + 0.85 * u) *
					smaller(1, t / 0.02) +
				grit(t) * 0.35
		}),
	sentinel_step: v =>
		wave(0.34, 0.74, 8581 + v * 997, r => {
			const low = thump(36, 80, 0.026)
			const f = 235 * jit(r, 0.08)
			const sole = makeSvf(760 * jit(r, 0.08), 1)
			const grit = fragments(r, 8, 0.03, 0.2, [900, 2600], 0.005)
			return t =>
				low(t) * Math.exp(-t / 0.085) * 1.3 +
				ringing(t, f, LIMESTONE) * 0.6 +
				sole.bp(r()) * Math.exp(-t / 0.032) * 1.2 +
				grit(t) * 0.25 +
				ringing(t - 0.045, f * 3.1, RIVET) * 0.12
		}),
	sentinel_swing: v =>
		wave(0.46, 0.7, 8621 + v * 997, r => {
			const low = makeSvf(300, 1)
			const edge = makeSvf(900, 2.6)
			const by = jit(r, 0.06)
			return (t, u) => {
				const swell = Number.max(0, Math.sin(Math.PI * u ** 0.7)) ** 1.5
				const noise = r()
				return (
					(low.bpDyn(noise, (190 + 420 * swell) * by, 1) * 2 +
						edge.bpDyn(noise, (520 + 620 * swell) * by, 2.6) * (0.7 + 0.3 * Math.sin(TAU * 17 * t)) * 0.5) *
					swell
				)
			}
		}),
	// Three drips, then none: the foot is up, and in the quiet it starts to fall.
	sentinel_weight: v =>
		wave(0.825, 0.64, 8661 + v * 997, r => {
			const f = 1150 * jit(r, 0.05)
			const air = makeSvf(400, 1.2)
			const mass = thump(52, 0, 1)
			return t => {
				const falls = rise(t, 0.55, 0.825) ** 2
				const drips = Number.sumAll(Array.map(DRIPS, (at, nth) => drip(t - at, f * (1 - nth * 0.09))))
				return flare(t) * 0.75 + drips * 0.9 + (air.bpDyn(r(), 300 + 900 * falls, 1.2) * 1.5 + mass(t) * 0.45) * falls
			}
		})
}
