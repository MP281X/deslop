// What Torn paper sounds like: a sheet as tall as a house door, canvas-heavy, and a street on fire that is heard only
// through the tear (lab/hook/yard/cast/sound.js).
import {MutableRef, Number, Schema} from 'effect'

import {SR, TAU, fragments, hum, jit, makeSvf, thump, wave} from './tone.ts'

import {clamp, f32, forRange, smaller} from '#rules/math.ts'

// Seconds over which the end of what goes on and on runs into its beginning.
const SEAM = 0.12

export type TornSound = typeof TornSound.Type
export const TornSound = Schema.Literals([
	'land_torn',
	'land_torn_full',
	'land_torn_heavy',
	'torn_broken',
	'torn_cut',
	'torn_die',
	'torn_fire',
	'torn_flop',
	'torn_open',
	'torn_red',
	'torn_sheet',
	'torn_slide',
	'torn_tear',
	'torn_through',
	'torn_turn',
	'torn_white'
])

// Weight 0 is light, 1 heavy, 2 fully loaded.
function hit(variant: number, weight: number) {
	return wave(0.2 + weight * 0.1, 0.68 + weight * 0.07, 6271 + weight * 20 + variant * 997, r => {
		const tear = makeSvf((1500 - weight * 170) * jit(r, 0.06), 1)
		const low = makeSvf(640 - weight * 70, 1.1)
		const spit = fragments(r, 8 + weight * 7, 0.02, 0.1 + weight * 0.07, [1600, 4400], 0.0035)
		const roar = makeSvf(900, 1)
		const deep = thump(58, 80, 0.02)
		return t => {
			const noise = r()
			const jag = 0.35 + 0.65 * Math.abs(Math.sin(t * 250 + variant) * Math.sin(t * 97))
			return (
				tear.bp(noise) * jag * hum(t, 0.001, 0.05 + weight * 0.035) * 2 +
				low.bp(noise) * Math.exp(-t / (0.035 + weight * 0.025)) * 1.4 +
				roar.bp(r()) * hum(t - 0.025, 0.012, 0.05 + weight * 0.02) * 0.8 +
				spit(t) * 0.45 +
				deep(t) * Math.exp(-t / (0.04 + weight * 0.03)) * 0.4
			)
		}
	})
}

// Without a seam.
function round(
	seconds: number,
	peak: number,
	seed: number,
	make: (r: () => number) => (t: number, u: number) => number
) {
	const all = wave(seconds + SEAM, peak, seed, make)
	const count = Math.floor(seconds * SR)
	const seam = Math.floor(SEAM * SR)
	const out = new Float32Array(all.subarray(0, count))
	forRange(0, seam, i => {
		out[i] = f32(all, i) * Math.sqrt(i / seam) + f32(all, count + i) * Math.sqrt(1 - i / seam)
	})
	return out
}

// A noise that wanders slowly, and how far from the middle it is.
function wander(r: () => number, speed: number, by: number) {
	const at = MutableRef.make(0)
	return () => {
		at.current += (r() - at.current) * speed
		return smaller(1, Math.abs(at.current) * by)
	}
}

export const TORN_SOUNDS: Record<TornSound, (variant: number) => Float32Array<ArrayBuffer>> = {
	land_torn: v => hit(v, 0),
	land_torn_full: v => hit(v, 2),
	land_torn_heavy: v => hit(v, 1),
	torn_broken: v =>
		wave(0.5, 0.72, 6331 + v * 997, r => {
			const high = makeSvf(1500, 1)
			const low = makeSvf(700, 1.2)
			return (t, u) => {
				const noise = r()
				const fold = 0.4 + 0.6 * Math.abs(Math.sin(TAU * (19 - 14 * u) * t))
				return (
					(high.bpDyn(noise, 2200 - 1500 * u, 1) * 1.7 + low.bp(noise)) *
					fold *
					(Math.exp(-t / 0.16) + Math.exp(-t / 0.012))
				)
			}
		}),
	torn_cut: v =>
		wave(0.26, 0.56, 6121 + v * 997, r => {
			const low = makeSvf(1300, 1.2)
			const high = makeSvf(2600, 2.4)
			const by = jit(r, 0.05)
			return (t, u) => {
				const swell = Number.max(0, Math.sin(Math.PI * u ** 0.7)) ** 1.5
				const noise = r()
				const flap = 0.55 + 0.45 * Math.sin(TAU * 41 * t)
				return (
					(low.bpDyn(noise, (600 + 1100 * swell) * by, 1.2) * 1.3 * flap +
						high.bpDyn(noise, (1500 + 1700 * swell) * by, 2.4) * 0.5) *
					swell
				)
			}
		}),
	// The fire goes out behind it, then there is only paper, and the paper lies down.
	torn_die: v =>
		wave(1, 0.64, 6361 + v * 997, r => {
			const roar = makeSvf(700, 1)
			const sheet = makeSvf(1600, 1)
			const crack = fragments(r, 26, 0.02, 0.6, [1500, 4300], 0.004)
			return (t, u) =>
				roar.bpDyn(r(), 1500 * Math.exp(-t * 3.4) + 420, 1) * Math.exp(-t / 0.16) * 2.1 +
				sheet.bpDyn(r(), 2300 - 1500 * u, 1) *
					(0.35 + 0.65 * Math.abs(Math.sin(t * 37 - t * t * 14))) *
					Number.max(0, Math.sin(Math.PI * clamp((t - 0.12) / 0.85))) ** 1.2 *
					1.2 +
				crack(t) * 0.4 * (1 - u)
		}),
	torn_fire: v =>
		round(1.9, 0.5, 6421 + v * 997, r => {
			const low = makeSvf(560, 0.9)
			const middle = makeSvf(1150, 1.1)
			const crack = fragments(r, 34, 0, 1.9, [1300, 4300], 0.003)
			const gust = wander(r, 0.0011, 70)
			return t => {
				const blows = gust()
				return (low.bp(r()) * 1.6 + middle.bp(r()) * 0.9) * (0.5 + blows) + crack(t) * 0.6
			}
		}),
	// Four metres of it at once on the stone, and the air goes out under the hem.
	torn_flop: v =>
		wave(0.6, 0.82, 6211 + v * 997, r => {
			const slap = makeSvf(1050, 1)
			const high = makeSvf(2300, 1.1)
			const air = makeSvf(1300, 1.1)
			const deep = thump(44, 90, 0.03)
			return (t, u) =>
				deep(t) * Math.exp(-t / 0.12) * 0.7 +
				(slap.bp(r()) * 1.9 + high.bp(r()) * 0.8) * (Math.exp(-t / 0.03) + hum(t - 0.035, 0.002, 0.03) * 0.6) +
				air.bpDyn(r(), 2100 - 1500 * u, 1.1) * hum(t - 0.03, 0.03, 0.14) * 1.1
		}),
	// The last fibre goes and the fire breathes out.
	torn_open: v =>
		wave(0.46, 0.74, 6031 + v * 997, r => {
			const fibre = makeSvf(1900, 1.1)
			const roar = makeSvf(700, 1)
			const crack = fragments(r, 22, 0, 0.3, [1400, 4400], 0.004)
			return (t, u) =>
				fibre.bp(r()) * (0.5 + 0.5 * Math.abs(Math.sin(t * 640))) * Math.exp(-t / 0.03) * 2 +
				roar.bpDyn(r(), 1500 - 950 * u, 1) * hum(t, 0.014, 0.13) * 2 +
				crack(t) * 0.5
		}),
	torn_red: v =>
		wave(0.38, 0.84, 6091 + v * 997, r => {
			const roar = makeSvf(620, 1.1)
			const high = makeSvf(1700, 1.6)
			const by = jit(r, 0.05)
			return (t, u) => {
				const noise = r()
				const beat = 0.55 + 0.45 * Math.sin(TAU * 17 * t + v)
				return (roar.bpDyn(noise, (520 + 620 * u) * by, 1.1) * 2 + high.bp(noise) * 0.8) * beat * hum(t, 0.02, 0.26)
			}
		}),
	// The wind lifts it, it is drawn tight, then it comes down faster and faster.
	torn_sheet: v =>
		wave(1.3, 0.54, 6181 + v * 997, r => {
			const low = makeSvf(900, 1.2)
			const high = makeSvf(2200, 2)
			const by = jit(r, 0.04)
			const phase = MutableRef.make(0)
			return (t, u) => {
				phase.current += (TAU * (u < 0.45 ? 7 + 14 * u : 14 + 60 * ((u - 0.45) / 0.55) ** 2)) / SR
				const noise = r()
				const sail = 0.35 + 0.65 * Math.abs(Math.sin(phase.current))
				const rise = u < 0.6 ? Math.sin((Math.PI * u) / 0.7) : 0
				const fall = clamp((u - 0.55) / 0.45) ** 1.6
				return (
					(low.bpDyn(noise, (600 + 700 * rise + 1500 * fall) * by, 1.2) *
						1.5 *
						sail *
						(0.25 + 0.7 * rise + 1.1 * fall) +
						high.bpDyn(noise, (1500 + 2200 * fall) * by, 2) * (0.12 + 0.3 * rise + 0.8 * fall)) *
					smaller(1, t / 0.02) *
					smaller(1, (1 - u) * 40)
				)
			}
		}),
	torn_slide: v =>
		wave(0.2, 0.3, 6151 + v * 997, r => {
			const high = makeSvf(2100 * jit(r, 0.1), 1.1)
			const low = makeSvf(800, 1.2)
			return (t, u) => {
				const noise = r()
				return (
					(high.bp(noise) + low.bp(noise) * 0.5) *
					Number.max(0, Math.sin(Math.PI * u ** 0.6)) ** 1.5 *
					(0.6 + 0.4 * Math.sin(t * 160 + v))
				)
			}
		}),
	torn_tear: v =>
		round(1.3, 0.5, 6391 + v * 997, r => {
			const low = makeSvf(1900, 1.1)
			const high = makeSvf(3500, 1.5)
			const give = wander(r, 0.012, 26)
			return () => {
				const jag = give()
				const noise = r()
				return (low.bp(noise) * 1.6 + high.bp(noise) * 0.6) * (0.2 + jag * jag)
			}
		}),
	torn_through: v =>
		wave(0.15, 0.5, 6241 + v * 997, r => {
			const cut = makeSvf(3600 * jit(r, 0.06), 3)
			return (t, u) => cut.bpDyn(r(), 4600 - 2400 * u, 3) * hum(t, 0.004, 0.04) * 2
		}),
	torn_turn: v =>
		wave(0.42, 0.5, 6001 + v * 997, r => {
			const high = makeSvf(1700, 1.2)
			const low = makeSvf(650, 1.3)
			const by = jit(r, 0.06)
			return (t, u) => {
				const noise = r()
				const flap = 0.35 + 0.65 * Math.abs(Math.sin(TAU * (13 - 9 * u) * t))
				return (
					(high.bpDyn(noise, (2600 - 1500 * u) * by, 1.2) * 1.5 + low.bp(noise) * 0.9) *
					flap *
					smaller(1, t / 0.008) *
					(1 - u) ** 0.9
				)
			}
		}),
	torn_white: v =>
		wave(0.3, 0.46, 6061 + v * 997, r => {
			const taut = makeSvf(2300, 7)
			const snap = makeSvf(1500, 1.4)
			const by = jit(r, 0.04)
			return (t, u) =>
				taut.bpDyn(r(), (1500 + 1900 * u) * by, 7) * hum(t, 0.004, 0.12) * 2 +
				(snap.bp(r()) * Math.exp(-t / 0.008) + snap.bp(r()) * hum(t - 0.06, 0.001, 0.01)) * 1.5
		})
}
