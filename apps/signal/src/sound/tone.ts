// What the fight's sounds are made of: noise, filters, bars that ring and pieces that fly.
import {Array, MutableRef, Number, Predicate, Tuple} from 'effect'

import {clamp, f32, forRange, larger, smaller} from '#rules/math.ts'

export const SR = 44_100
export const TAU = Math.PI * 2

export type Random = () => number
// What is heard at a moment, in seconds and as a share of the whole.
export type Sample = (t: number, u: number) => number
export type Make = (r: Random, v: number) => Sample
export type Modes = readonly (readonly [ratio: number, fades: number, gain: number])[]
export type Rendered = {readonly rate: number; readonly samples: Float32Array<ArrayBuffer>}
export type Sounds = Readonly<Record<string, (variant: number) => Rendered>>

export const BARS = [
	[1, 0.5, 0.05],
	[1.47, 0.5, 0.042],
	[2.38, 0.42, 0.03],
	[3.61, 0.3, 0.02]
] as const satisfies Bars

export function prng(seed: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Unsigned 32-bit xorshift state.
	const initial = seed >>> 0
	const state = MutableRef.make(initial === 0 ? 1 : initial)
	return () => {
		// oxlint-disable-next-line eslint/no-bitwise -- Xorshift32 step 1.
		const a = state.current ^ (state.current << 13)
		// oxlint-disable-next-line eslint/no-bitwise -- Xorshift32 step 2.
		const b = a ^ (a >>> 17)
		// oxlint-disable-next-line eslint/no-bitwise -- Xorshift32 step 3.
		const c = b ^ (b << 5)
		state.current = c
		// oxlint-disable-next-line eslint/no-bitwise -- Normalize unsigned 32-bit integer to [-1, 1].
		return Number.decrement(((c >>> 0) / 4_294_967_296) * 2)
	}
}

export function jit(rng: Random, amount = 0.08) {
	return 1 + rng() * amount
}

function strays(r: Random, spread: number) {
	return spread > 0 ? jit(r, spread) : 1
}

export function makeSvf(fc: number, q = 1, sr = SR) {
	const g = Math.tan((Math.PI * clamp(fc, 20, sr * 0.45)) / sr)
	const k = 1 / Number.max(0.15, q)
	const a1 = 1 / (1 + g * (g + k))
	const a2 = g * a1
	const a3 = g * a2
	const ic1 = MutableRef.make(0)
	const ic2 = MutableRef.make(0)

	function stepFilter(x: number, fA1: number, fA2: number, fA3: number) {
		const v3 = x - ic2.current
		const v1 = fA1 * ic1.current + fA2 * v3
		const v2 = ic2.current + fA2 * ic1.current + fA3 * v3
		ic1.current = 2 * v1 - ic1.current
		ic2.current = 2 * v2 - ic2.current
		return {v1, v2}
	}

	return {
		bp(x: number) {
			return stepFilter(x, a1, a2, a3).v1
		},
		bpDyn(x: number, nfc: number, nq = q) {
			const ng = Math.tan((Math.PI * clamp(nfc, 20, sr * 0.45)) / sr)
			const na1 = 1 / (1 + ng * (ng + 1 / Number.max(0.15, nq)))
			const na2 = ng * na1
			return stepFilter(x, na1, na2, ng * na2).v1
		},
		hp(x: number) {
			const s = stepFilter(x, a1, a2, a3)
			return x - k * s.v1 - s.v2
		},
		lp(x: number) {
			return stepFilter(x, a1, a2, a3).v2
		}
	}
}

// How far a tone of a changing pitch has turned.
export function turning() {
	const phase = MutableRef.make(0)
	return (hz: number) => {
		phase.current += (TAU * hz) / SR
		return phase.current
	}
}

function sumModes(modes: Modes, base: number, t: number) {
	const sum = MutableRef.make(0)
	for (const mode of modes) sum.current += Math.sin(TAU * base * mode[0] * t) * Math.exp(-t / mode[1]) * mode[2]
	return sum.current
}

export function finish(buf: Float32Array<ArrayBuffer>, targetPeak = 0.72, drive = 1.15) {
	const out = Float32Array.from(buf)
	const fade = Number.min(buf.length, Math.floor(SR * 0.002))
	forRange(0, fade, index => {
		const at = Number.decrement(buf.length) - index
		out[at] = f32(out, at) * (index / fade)
	})
	const peak = MutableRef.make(0)
	forRange(0, buf.length, index => {
		const y = Math.tanh(f32(out, index) * drive)
		out[index] = y
		const amp = Math.abs(y)
		if (amp > peak.current) peak.current = amp
	})
	if (peak.current > 1e-6) {
		const gain = targetPeak / peak.current
		forRange(0, buf.length, index => {
			out[index] = f32(out, index) * gain
		})
	}
	return out
}

// A sound of the hook, told moment by moment.
export function sampled(seed: number, seconds: number, peak: number, make: Make) {
	return (v: number) => {
		const at = make(prng(seed + v * 977), v)
		const count = Math.floor(seconds * SR)
		const out = Float32Array.from({length: count}, (_, i) =>
			Math.tanh(at(i / SR, i / count) * Number.min(1, (count - i) / 400))
		)
		const most = Array.reduce(out, 1e-6, (loudest, value) => larger(loudest, Math.abs(value)))
		return {rate: SR, samples: Float32Array.from(out, value => (value * peak) / most)}
	}
}

// The end of what goes on and on runs into its beginning: as long as before, without the seam.
export function looped(all: Float32Array, seam: number) {
	const count = all.length - seam
	const out = Float32Array.from(all.subarray(0, count))
	forRange(0, seam, i => {
		out[i] = f32(all, i) * Math.sqrt(i / seam) + f32(all, count + i) * Math.sqrt(1 - i / seam)
	})
	return out
}

// Swells once and is gone again.
export function arch(u: number) {
	return larger(0, Math.sin(Math.PI * u))
}

export function hump(t: number, until: number, fades: number) {
	return t < until ? (t / until) ** 2 : Math.exp(-(t - until) / fades)
}

export function fragments(
	r: Random,
	count: number,
	when: readonly [from: number, to: number, decay: number],
	band: readonly [low: number, high: number]
) {
	const decay = when[2]
	const pieces = Array.makeBy(count, () => ({
		at: when[0] + (when[1] - when[0]) * Math.abs(r()) ** 1.5,
		frequency: band[0] * (band[1] / band[0]) ** Math.abs(r()),
		gain: 0.4 + 0.6 * Math.abs(r())
	}))
	return (t: number) => {
		const sum = MutableRef.make(0)
		for (const piece of pieces) {
			const x = t - piece.at
			if (x > 0 && x < decay * 7) {
				sum.current += Math.sin(TAU * piece.frequency * x) * piece.gain * Math.exp(-x / decay) * smaller(1, x / 0.0004)
			}
		}
		return sum.current
	}
}

export type Bars = readonly (readonly [ratio: number, gain: number, seconds: number])[]

// Something struck: how each of its partials rings.
export function ringing(t: number, f: number, bars: Bars = BARS) {
	const sum = MutableRef.make(0)
	if (t < 0) return 0
	for (const bar of bars) {
		if (t < bar[2] * 7) sum.current += Math.sin(TAU * f * bar[0] * t) * bar[1] * Math.exp(-t / bar[2])
	}
	return sum.current
}

function render(seconds: number, sample: Sample) {
	return Float32Array.from({length: Math.floor(seconds * SR)}, (_, i) => sample(i / SR, i / SR / seconds))
}

// One sound of the hero and of what all bodies share: its seed, how long it is and how far that strays, how loud and how
// hard it is driven, and what it is made of.
export function shot(
	seed: number,
	long: readonly [seconds: number, spread: number],
	loud: readonly [peak: number, drive: number],
	make: Make
) {
	return (v: number) => {
		const r = prng(seed + v * 997)
		return {rate: SR, samples: finish(render(long[0] * strays(r, long[1]), make(r, v)), loud[0], loud[1])}
	}
}

// One sound of a body of its own.
export function wave(seconds: number, peak: number, seed: number, make: Make) {
	return (v: number) => {
		const r = prng(seed + v * 997)
		forRange(0, 9, () => {
			r()
		})
		return {rate: SR, samples: finish(render(seconds, make(r, v)), peak, 1.25)}
	}
}

// How loud a part of a sound is: seconds in which it fades, or in which it rises and fades and after which it begins.
export type Fade =
	| Sample
	| number
	| readonly [rises: number, fades: number]
	| readonly [rises: number, fades: number, after: number]
export type Band = readonly [hz: number, spread: number, q: number, fade: Fade, gain: number]

function fading(fade: Fade) {
	if (Predicate.isFunction(fade)) return {after: -1, level: fade}
	if (Predicate.isNumber(fade)) return {after: -1, level: (t: number) => Math.exp(-t / fade)}
	return {
		after: fade.length === 3 ? fade[2] : -1,
		level: (t: number) => (fade[0] > 0 ? 1 - Math.exp(-t / fade[0]) : 1) * Math.exp(-t / fade[1])
	}
}

export function layers(...makes: readonly Make[]): Make {
	return (r, v) => {
		const parts = Array.map(makes, make => make(r, v))
		return (t, u) => {
			const sum = MutableRef.make(0)
			for (const part of parts) sum.current += part(t, u)
			return sum.current
		}
	}
}

export function tone(hz: number, spread: number, fade: Fade, gain: number): Make {
	return r => {
		const f = hz * strays(r, spread)
		const loud = fading(fade)
		const from = larger(0, loud.after)
		return (t, u) => (t > loud.after ? Math.sin(TAU * f * (t - from)) * loud.level(t - from, u) * gain : 0)
	}
}

export function bell(hz: number, spread: number, modes: Modes): Make {
	return r => {
		const base = hz * strays(r, spread)
		return t => sumModes(modes, base, t)
	}
}

// One noise through as many filters.
export function noise(...bands: readonly [Band, ...Band[]]): Make {
	return r => {
		const parts = Array.map(bands, band => ({
			...fading(band[3]),
			filter: makeSvf(band[0] * strays(r, band[1]), band[2]),
			gain: band[4]
		}))
		const first = parts[0]
		const from = larger(0, first.after)
		return (t, u) => {
			if (t <= first.after) return 0
			const w = r()
			const sum = MutableRef.make(0)
			for (const part of parts) sum.current += part.filter.bp(w) * part.level(t - from, u) * part.gain
			return sum.current
		}
	}
}

// A blow on something hollow: its tone falls from one pitch to another, with as much of the octave above.
export function drum(
	pitch: readonly [from: number, strays: number, to: number, strays: number],
	fall: readonly [seconds: number, fade: Fade],
	gain: number,
	octave = 0
): Make {
	return r => {
		const high = pitch[0] * strays(r, pitch[1])
		const low = pitch[2] * strays(r, pitch[3])
		const turn = turning()
		const loud = fading(fall[1])
		return (t, u) => {
			const phase = turn(low + (high - low) * Math.exp(-t / fall[0]))
			return (Math.sin(phase) * gain + Math.sin(phase * 2) * octave) * loud.level(t, u)
		}
	}
}

// Rises and fades from the moment it begins.
export function hum(t: number, rises: number, fades: number) {
	return t < 0 ? 0 : (1 - Math.exp(-t / rises)) * Math.exp(-t / fades)
}

export function longer(bars: Bars, by: number): Bars {
	return Array.map(bars, bar => Tuple.make(bar[0], bar[1], bar[2] * by))
}

// A thump that falls from `high` above `low`.
export function thump(low: number, high: number, falls: number) {
	const phase = turning()
	return (t: number) => Math.sin(phase(low + high * Math.exp(-t / falls)))
}

// From one pitch up to a second until its moment, and down to a third.
export function sweep(r: Random, top: number, pitches: readonly [number, number, number], spread: number) {
	const from = pitches[0] * jit(r, spread)
	const most = pitches[1] * jit(r, spread)
	const to = pitches[2] * jit(r, spread)
	return (u: number) => (u < top ? from + ((most - from) * u) / top : most + ((to - most) * (u - top)) / (1 - top))
}

// Something hard drawn over something rough, as hard as it is pressed: a pencil on paper, a claw on stone.
export function scratch(r: Random, f: number) {
	const low = makeSvf(f, 2)
	const high = makeSvf(f * 2.1, 1.6)
	const grain = MutableRef.make(0)
	return (press: number, speed = 1) => {
		grain.current += (r() - grain.current) * 0.16
		const grit = r() * (0.35 + 2.2 * Math.abs(grain.current))
		return (low.bpDyn(grit, f * speed, 2) + high.bpDyn(grit, f * 2.1 * speed, 1.6) * 0.6) * press
	}
}

// What a blow that can be turned aside says as it begins: a glint, as the shared white warning.
export function glint(t: number) {
	return (Math.sin(TAU * 1620 * t) * 0.52 + Math.sin(TAU * 2590 * t) * 0.36) * hum(t, 0.003, 0.054)
}

// What a blow that cannot be says: two tones that quarrel and climb, as the shared red warning.
export function flare(t: number) {
	const phase = TAU * (460 + 586 * t) * t
	return (Math.tanh(Math.sin(phase) * 2.2) * 0.44 + Math.sin(phase * Math.SQRT2) * 0.38) * hum(t, 0.008, 0.11)
}

// Rises from 0 to 1 between two moments and stays there.
export function rise(t: number, from: number, to: number) {
	return clamp((t - from) / (to - from))
}
