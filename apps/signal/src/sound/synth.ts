// Every sound there is, one record each: a pure function of its seed and variant, made on the worker.
import {Array, Number, Record, Schema} from 'effect'

import {CAGED_SOUNDS} from './caged.ts'
import {CUE_SOUNDS} from './cue.ts'
import {DOORMAN_SOUNDS} from './doorman.ts'
import {HALF_SOUNDS} from './half.ts'
import {WEATHER_SOUNDS} from './rain.ts'
import {SENTINEL_SOUNDS} from './sentinel.ts'
import {STALKER_SOUNDS} from './stalker.ts'
import {
	TAU,
	bell,
	drum,
	hum,
	hump,
	jit,
	layers,
	makeSvf,
	noise,
	sampled,
	shot,
	sweep,
	tone,
	turning,
	wave
} from './tone.ts'
import type {Sounds} from './tone.ts'
import {TORN_SOUNDS} from './torn.ts'

import {clamp, larger, smaller} from '#rules/math.ts'

type Part = readonly [hz: number, q: number, gain: number]

function softStep(
	seed: number,
	seconds: number,
	parts: readonly [band: Part, low: Part],
	shape: readonly [number, number, number]
) {
	return shot(seed, [seconds, 0.08], [shape[2], 1.05], r => {
		const band = parts[0]
		const low = parts[1]
		const high = makeSvf(band[0] * jit(r, 0.09), band[1])
		const bass = makeSvf(low[0], low[1])
		return (_, u) => {
			const w = r()
			return (high.bp(w) * band[2] + bass.lp(w) * low[2]) * Math.sin(Math.PI * u ** shape[0]) ** shape[1]
		}
	})
}

// What the hero does, what every body shares, and the hook.
const SHARED = {
	being_hit: shot(
		707,
		[0.245, 0.07],
		[0.76, 1.35],
		layers(
			drum([152, 0.06, 64, 0.05], [0.032, [0.0024, 0.082]], 0.62),
			tone(565, 0.06, [0.0024, 0.072], 0.78),
			tone(815, 0.06, [0.0024, 0.052], 0.46),
			noise([710, 0.07, 1.45, [0.0024, 0.068], 1.45], [1080, 0.07, 1.8, [0.0024, 0.022], 0.75])
		)
	),
	// The bite, and the pull behind it.
	bite: sampled(1301, 0.62, 0.6, r => {
		const pull = makeSvf(420, 1.1)
		const crack = makeSvf(3400, 1.4)
		const j = jit(r, 0.05)
		return t =>
			(Math.sin(TAU * 1870 * j * t) * 0.5 + Math.sin(TAU * 2930 * j * t) * 0.3) * Math.exp(-t / 0.028) +
			Math.sin(TAU * (150 - 420 * smaller(t, 0.15)) * t) * Math.exp(-t / 0.05) +
			(crack.bp(r()) / 1.4) * Math.exp(-t / 0.008) +
			(pull.bpDyn(r(), 420 + 1500 * smaller(t / 0.4, 1)) / 1.1) * hump(t, 0.34, 0.09) * 1.9
	}),
	block: shot(
		404,
		[0.092, 0.07],
		[0.68, 1.35],
		layers(
			drum([160, 0, 92, 0], [0.008, 0.02], 0.26),
			tone(520, 0.06, 0.022, 0.34),
			tone(1040, 0.06, 0.019, 0.52),
			tone(1640, 0.06, 0.016, 0.62),
			tone(2420, 0.06, 0.013, 0.42),
			noise([1950, 0.08, 2.2, 0.009, 1.5])
		)
	),
	broken: shot(
		1313,
		[0.24, 0.06],
		[0.72, 1.3],
		layers(
			drum([142, 0, 52, 0], [0.024, 0.072], 0.52),
			tone(760, 0.07, 0.052, 0.55),
			tone(1480, 0.07, 0.036, 0.42),
			noise([1580, 0.08, 1.4, 0.032, 1.35]),
			noise([2850, 0, 1.4, [0, 0.044, 0.035], 0.92])
		)
	),
	charge: shot(1010, [0.92, 0], [0.58, 1.22], r => {
		const [one, two] = [turning(), turning()]
		const grind = makeSvf(620, 3)
		const air = makeSvf(1400, 1.8)
		return (t, u) => {
			const f = (260 + 380 * u * u) * jit(r, 0.002)
			const strain = (Math.sin(one(f)) * 0.32 + Math.sin(two(f * 2.02)) * 0.42) * (0.75 + 0.25 * Math.sin(t * 36))
			const w = r()
			return (
				(strain + (grind.bpDyn(w, 580 + 1450 * u * u, 3.2) * 1.15 + air.bpDyn(w, 1050 + 2100 * u, 1.7) * 0.48)) *
				clamp(t / 0.08) *
				(1 - clamp((t - 0.84) / 0.08)) *
				(0.3 + 0.7 * u * u)
			)
		}
	}),
	dash: shot(1515, [0.17, 0.07], [0.52, 1.15], r => {
		const wind = makeSvf(620, 1.2)
		const snap = makeSvf(2900 * jit(r, 0.08), 1.6)
		return (t, u) =>
			wind.bpDyn(r(), 420 + 1150 * (1 - u), 1.2) * hum(t, 0.008, 0.058) * 0.95 +
			(t > 0.012 ? snap.bp(r()) * Math.exp(-(t - 0.012) / 0.009) * 0.72 : 0) +
			(t > 0.036 ? snap.hp(r()) * Math.exp(-(t - 0.036) / 0.007) * 0.42 : 0)
	}),
	dashend: shot(1616, [0.12, 0.08], [0.36, 1.1], r => {
		const skid = makeSvf(1900 * jit(r, 0.09), 1.7)
		const low = makeSvf(320, 1.1)
		return t => {
			const w = r()
			return (skid.bp(w) * 0.9 + low.lp(w) * 0.45) * hum(t, 0.008, 0.036)
		}
	}),
	die: shot(
		1414,
		[0.56, 0.05],
		[0.74, 1.3],
		layers(
			drum([124, 0, 38, 0], [0.045, [0.004, 0.13]], 0.58),
			tone(640, 0.06, 0.085, 0.55),
			tone(1380, 0.06, [0, 0.075, 0.065], 0.45),
			noise([820, 0, 1.4, [0.005, 0.095], 1.15]),
			noise([1650, 0, 2, [0, 0.075, 0.065], 1.05]),
			r => {
				const ink = makeSvf(750, 1.3)
				return (t, u) =>
					ink.bpDyn(r(), 1350 * Math.exp(-t * 2.6) + 520, 1.35) *
					Math.sin(Math.PI * clamp(u)) ** 1.15 *
					Math.exp(-t / 0.3) *
					1.15
			}
		)
	),
	dry: sampled(2111, 0.07, 0.3, r => {
		const click = makeSvf(3100, 2.4)
		const j = jit(r, 0.05)
		return t =>
			(click.bpDyn(r(), 3100 * j, 2.4) / 2.4) * Math.exp(-t / 0.004) +
			Math.sin(TAU * 1240 * j * t) * Math.exp(-t / 0.009) * 0.5 +
			(click.bpDyn(r(), 1900 * j, 3) / 3) * Math.exp(-(((t - 0.028) / 0.004) ** 2)) * 0.7
	}),
	hook: sampled(911, 0.2, 0.4, r => {
		const air = makeSvf(900, 2.2)
		const reel = makeSvf(2600, 5)
		const j = jit(r, 0.06)
		return t =>
			(air.bpDyn(r(), (900 + 5200 * t) * j) / 2.2) * hump(t, 0.02, 0.05) +
			(reel.bpDyn(r(), 2600 * j) / 5) * (Math.sin(TAU * 62 * t) > 0.2 ? 0.5 : 0.1) * Math.exp(-t / 0.07)
	}),
	// Breath first, then a bone horn that slides up to its note and cracks a little over it.
	horn: wave(1.05, 0.74, 1451, r => {
		const phase = turning()
		const breath = makeSvf(720, 1.1)
		const throat = makeSvf(640, 1.6)
		const by = jit(r, 0.05)
		return (t, u) => {
			const loud = clamp((t - 0.03) / 0.09) * clamp((1 - u) / 0.3) ** 1.3
			const at = phase((176 + 42 * clamp(t / 0.16) + 9 * clamp((u - 0.5) * 3)) * by + 2.4 * Math.sin(TAU * 5.6 * t) * u)
			const reed = Math.tanh((Math.sin(at) + 0.55 * Math.sin(at * 2) + 0.3 * Math.sin(at * 3)) * 2.2)
			return (
				reed * loud * 0.55 + throat.bp(reed) * loud * 0.8 + breath.bp(r()) * (loud * 0.35 + hum(t, 0.01, 0.05) * 0.8)
			)
		}
	}),
	ink_enter: shot(2707, [0.32, 0], [0.56, 1.18], r => {
		const [low, high] = [turning(), turning()]
		const fold = makeSvf(720, 1.5)
		return (t, u) =>
			(Math.sin(low(68 - 28 * u)) * 0.45 +
				Math.sin(high(620 - 140 * u)) * 0.38 +
				fold.bpDyn(r(), 980 - 440 * u, 1.45) * 1.15) *
			hum(t, 0.016, 0.145)
	}),
	ink_exit: shot(2808, [0.18, 0], [0.34, 1.1], r => {
		const air = makeSvf(1600, 1.3)
		return (_, u) => air.bpDyn(r(), 550 + 2400 * u, 1.4) * Math.sin(Math.PI * u ** 0.65)
	}),
	jump: shot(1717, [0.135, 0.07], [0.42, 1.1], r => {
		const lift = makeSvf(800, 1.3)
		const tap = makeSvf(1400 * jit(r, 0.08), 1.8)
		const push = turning()
		return (t, u) =>
			Math.sin(push(95 + 75 * u)) * Math.exp(-t / 0.022) * 0.42 +
			tap.bp(r()) * Math.exp(-t / 0.011) * 0.65 +
			lift.bpDyn(r(), 460 + 980 * u, 1.3) * Math.sin(Math.PI * u) * 0.62
	}),
	land: shot(
		1818,
		[0.15, 0.07],
		[0.56, 1.22],
		layers(
			drum([140, 0, 56, 0], [0.016, 0.04], 0.52),
			tone(760, 0.07, 0.024, 0.45),
			noise([1280, 0.08, 1.4, 0.026, 1.15]),
			noise([820, 0, 1.2, [0, 0.052, 0.016], 0.78])
		)
	),
	land_cloth: shot(
		101,
		[0.165, 0.08],
		[0.69, 1.25],
		layers(drum([190, 0.07, 84, 0.06], [0.018, 0.036], 0.34), (r, v) => {
			const rip = 1520 * jit(r, 0.1)
			const snap = makeSvf(2550 * jit(r, 0.09), 1.8)
			const cloth = noise(
				[rip, 0, 1.35, t => hum(t, 0.0014, 0.044) * (0.76 + 0.24 * Math.sin(t * 215 + v)), 1.55],
				[1040, 0.08, 1.15, [0.0014, 0.042], 1.5]
			)(r, v)
			return (t, u) => cloth(t, u) + snap.bp(r()) * Math.exp(-t / 0.01) * 0.42
		})
	),
	land_cloth_full: shot(
		161,
		[0.34, 0.06],
		[0.82, 1.45],
		layers(
			drum([138, 0.06, 48, 0.05], [0.042, 0.105], 0.72, 0.28),
			tone(620, 0.06, [0.0016, 0.068], 0.5),
			tone(1180, 0.06, [0.0016, 0.048], 0.34),
			(r, v) =>
				noise(
					[1180, 0.09, 1.15, t => hum(t, 0.0016, 0.095) * (0.7 + 0.3 * Math.sin(t * 140 + v)), 1.65],
					[740, 0.08, 1.1, [0.0016, 0.092], 1.5]
				)(r, v),
			noise([2100, 0.09, 1.5, [0.003, 0.072, 0.045], 0.95])
		)
	),
	land_cloth_heavy: shot(
		131,
		[0.245, 0.07],
		[0.77, 1.35],
		layers(
			drum([155, 0.06, 62, 0.06], [0.028, 0.068], 0.58, 0.22),
			tone(680, 0.07, 0.038, 0.4),
			(r, v) =>
				noise(
					[1320, 0.09, 1.25, t => hum(t, 0.0018, 0.068) * (0.72 + 0.28 * Math.sin(t * 165 + v)), 1.55],
					[880, 0.08, 1.15, [0.0018, 0.064], 1.55]
				)(r, v),
			noise([2250, 0.09, 1.6, [0, 0.038, 0.032], 0.58])
		)
	),
	land_iron: shot(
		303,
		[0.21, 0.08],
		[0.7, 1.25],
		layers(
			bell(710, 0.06, [
				[1, 0.075, 0.55],
				[2.13, 0.058, 0.48],
				[3.68, 0.042, 0.36],
				[5.42, 0.026, 0.24]
			]),
			noise([2400, 0.08, 2.2, 0.011, 1.1]),
			() => t => Math.sin(TAU * (85 + 65 * Math.exp(-t / 0.01)) * t) * Math.exp(-t / 0.03) * 0.35
		)
	),
	land_stone: shot(
		202,
		[0.165, 0.08],
		[0.7, 1.35],
		layers(
			drum([151, 0, 56, 0], [0.012, 0.032], 0.45),
			tone(890, 0.08, 0.028, 0.5),
			tone(1780, 0.08, 0.02, 0.42),
			tone(2960, 0.08, 0.014, 0.3),
			r => {
				const grit = makeSvf(3100 * jit(r, 0.1), 1.4)
				const crack = makeSvf(1450 * jit(r, 0.08), 1.8)
				return t => crack.bp(r()) * Math.exp(-t / 0.016) * 1.15 + grit.bp(r()) * hum(t, 0.003, 0.055) * 0.55
			}
		)
	),
	// The rope cracks and the wind has him until he comes down.
	letgo: sampled(1709, 1.75, 0.74, (r, v) => {
		const gust = makeSvf(380, 1.3)
		const crack = makeSvf(2900, 1.2)
		const wind = makeSvf(520, 0.9)
		const j = jit(r, 0.06)
		return t =>
			(crack.bpDyn(r(), 2900 * j) / 1.2) * Math.exp(-t / 0.011) * 1.5 +
			Math.sin(TAU * (210 * j - 500 * smaller(t, 0.2)) * t) * Math.exp(-t / 0.06) * 0.7 +
			(gust.bpDyn(r(), 380 + 1500 * Math.exp(-(((t - 0.2) / 0.17) ** 2))) / 1.3) * hump(t, 0.16, 0.2) * 1.5 +
			(wind.bpDyn(r(), (520 + 240 * Math.sin(TAU * 1.7 * t + v) + 380 * t) * j) / 0.9) *
				smaller(1, t / 0.3) *
				Math.exp(-larger(0, Number.decrement(t)) / 0.25) *
				0.55
	}),
	parry: shot(
		505,
		[0.38, 0.05],
		[0.83, 1.22],
		layers(
			bell(2380, 0.045, [
				[1, 0.145, 0.58],
				[1.518, 0.125, 0.48],
				[2.245, 0.095, 0.34],
				[2.91, 0.068, 0.22]
			]),
			(r, v) => {
				const crackAt = 0.058 * jit(r, 0.06)
				const ping = makeSvf(4600 * jit(r, 0.06), 3)
				const low = makeSvf(3400 * jit(r, 0.08), 1.2)
				const high = makeSvf(5900 * jit(r, 0.08), 1.6)
				const sub = drum([110, 0, 44, 0], [0.018, [0.0012, 0.055]], 0.34)(r, v)
				return (at, u) => {
					const contact = ping.bp(r()) * Math.exp(-at / 0.005) * 0.9
					const t = at - crackAt
					if (t < 0) return contact
					const w = r()
					const jag = 0.65 + 0.35 * Math.sin(t * 340) * Math.cos(t * 590 + v)
					return (
						contact +
						(low.bp(w) * 1.15 + high.bp(w) * 0.95) * hum(t, 0.0012, 0.058) * jag +
						high.hp(r()) * Math.exp(-t / 0.007) * 0.75 +
						sub(t, u)
					)
				}
			}
		)
	),
	red_warn: shot(1111, [0.29, 0.06], [0.66, 1.3], r => {
		const [one, two] = [turning(), turning()]
		const saw = makeSvf(1250, 3.2)
		const crack = makeSvf(3100, 1.8)
		return (t, u) => {
			const f = (460 + 340 * u) * (1 + 0.015 * Math.sin(t * 140))
			return (
				(Math.tanh(Math.sin(one(f)) * 2.2) * 0.44 +
					Math.sin(two(f * Math.SQRT2)) * 0.38 +
					saw.bpDyn(r(), 820 + 1450 * u, 3.3) * 1.05) *
					hum(t, 0.008, 0.14) +
				crack.bp(r()) * Math.exp(-t / 0.014) * 0.78
			)
		}
	}),
	scrape: shot(2020, [0.11, 0.09], [0.38, 1.15], r => {
		const low = makeSvf(2400 * jit(r, 0.1), 3.4)
		const high = makeSvf(4400 * jit(r, 0.1), 2.8)
		return (t, u) => {
			const w = r()
			return (low.bp(w) * 0.9 + high.bp(w) * 0.65) * Math.sin(Math.PI * u) * (0.7 + 0.3 * Math.sin(t * 260))
		}
	}),
	slam: shot(
		1919,
		[0.34, 0.06],
		[0.78, 1.38],
		layers(
			drum([144, 0, 36, 0], [0.028, [0.002, 0.105]], 0.65),
			tone(680, 0.07, 0.068, 0.62),
			tone(1220, 0.07, 0.046, 0.42),
			noise([1450, 0.08, 1.25, 0.044, 1.55]),
			noise([2850, 0, 1.35, [0.01, 0.105], 0.92])
		)
	),
	step_grass: softStep(
		2505,
		0.095,
		[
			[1550, 1.1, 0.78],
			[220, 1.2, 0.55]
		],
		[0.75, 1.5, 0.27]
	),
	step_leaves: shot(2303, [0.115, 0.08], [0.3, 1.15], r => {
		const low = makeSvf(2800 * jit(r, 0.1), 1.5)
		const high = makeSvf(5400 * jit(r, 0.1), 1.8)
		const rustles = Array.map([0.006, 0.022, 0.044, 0.068], at => at * jit(r, 0.12))
		return t => {
			const w = r()
			return (
				(low.bp(w) * 0.85 + high.bp(w) * 0.72) *
				Number.sumAll(Array.map(rustles, (at, nth) => (t < at ? 0 : Math.exp(-(t - at) / 0.011) * (1 - nth * 0.16))))
			)
		}
	}),
	step_sand: softStep(
		2404,
		0.11,
		[
			[2600, 1, 0.85],
			[680, 1.1, 0.35]
		],
		[0.8, 1.4, 0.28]
	),
	step_stone: shot(
		2101,
		[0.068, 0.09],
		[0.3, 1.15],
		layers(
			drum([152, 0, 82, 0], [0.008, 0.018], 0.55),
			noise([1650, 0.1, 1.9, 0.01, 0.95]),
			noise([3400, 0.1, 1.6, 0.016, 0.38])
		)
	),
	step_water: shot(2202, [0.125, 0.08], [0.32, 1.1], (r, v) => {
		const splash = makeSvf(3200 * jit(r, 0.1), 1.2)
		const high = makeSvf(5600, 1.5)
		const bubble = 620 * jit(r, 0.12)
		const phase = turning()
		return (t, u) => {
			const w = r()
			return (
				Math.sin(phase(bubble * (1 + 1.4 * u))) * Math.exp(-Math.abs(t - 0.022) / 0.014) * 0.35 +
				(splash.bp(w) * 0.85 + high.bp(w) * 0.62) * hum(t, 0.004, 0.038) * (0.7 + 0.3 * Math.sin(t * 180 + v))
			)
		}
	}),
	step_wood: shot(
		2606,
		[0.088, 0.08],
		[0.32, 1.15],
		layers(
			tone(210, 0.07, 0.024, 0.36),
			tone(640, 0.07, 0.022, 0.62),
			tone(1220, 0.07, 0.014, 0.38),
			noise([1380, 0.09, 1.6, 0.012, 1.05])
		)
	),
	swing_heavy: shot(909, [0.34, 0.07], [0.62, 1.18], r => {
		const low = makeSvf(480, 1.1)
		const middle = makeSvf(1050, 1.6)
		const pitch = sweep(r, 0.38, [460, 980, 380], 0.07)
		const body = turning()
		return (_, u) => {
			const env = Math.sin(Math.PI * u ** 0.72) ** 1.55
			const f = pitch(u)
			const w = r()
			return (
				(low.bpDyn(w, f, 1.15) * 1.25 + middle.bpDyn(w, f * 1.55, 1.9) * 0.65 + Math.sin(body(74 + 54 * env)) * 0.18) *
				env
			)
		}
	}),
	swing_light: shot(808, [0.19, 0.08], [0.56, 1.12], r => {
		const low = makeSvf(950, 1.4)
		const high = makeSvf(2100, 2.2)
		const pitch = sweep(r, 0.35, [600, 1580, 520], 0.09)
		return (_, u) => {
			const f = pitch(u)
			const w = r()
			return (low.bpDyn(w, f, 1.35) * 1.15 + high.bpDyn(w, f * 1.5, 2.4) * 0.36) * Math.sin(Math.PI * u ** 0.68) ** 1.6
		}
	}),
	white_warn: shot(
		1212,
		[0.16, 0.06],
		[0.58, 1.18],
		layers(
			tone(1620, 0.05, [0.003, 0.054], 0.52),
			tone(2590, 0.05, [0.003, 0.054], 0.36),
			noise([2800, 0, 2.6, 0.014, 0.62])
		)
	)
} satisfies Sounds

export const FIGHT_SOUNDS = {
	...CAGED_SOUNDS,
	...DOORMAN_SOUNDS,
	...HALF_SOUNDS,
	...SENTINEL_SOUNDS,
	...STALKER_SOUNDS,
	...TORN_SOUNDS,
	...SHARED
}
export const SOUNDS = {...FIGHT_SOUNDS, ...CUE_SOUNDS, ...WEATHER_SOUNDS}
export type SoundKind = typeof SoundKind.Type
export const SoundKind = Schema.Literals(Record.keys(SOUNDS))
