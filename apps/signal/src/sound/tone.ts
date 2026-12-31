// What the fight's sounds are made of: noise, filters, bars that ring and pieces that fly.
import {Array, MutableRef, Number, Tuple} from 'effect'

import {clamp, f32, forRange, larger, smaller} from '#rules/math.ts'

export const SR = 44_100
export const TAU = Math.PI * 2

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

export function jit(rng: () => number, amount = 0.08) {
	return 1 + rng() * amount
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

export function sumModes(modes: readonly (readonly [number, number, number])[], t: number) {
	const sum = MutableRef.make(0)
	for (const mode of modes) sum.current += Math.sin(TAU * mode[0] * t) * Math.exp(-t / mode[1]) * mode[2]
	return sum.current
}

export function makeDualPhase(dur: number) {
	const n = Math.floor(dur * SR)
	return {n, out: new Float32Array(n), p1: MutableRef.make(0), p2: MutableRef.make(0)}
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
export function sampled(seconds: number, peak: number, at: (t: number) => number) {
	const count = Math.floor(seconds * SR)
	const out = new Float32Array(count)
	forRange(0, count, i => {
		out[i] = Math.tanh(at(i / SR) * Number.min(1, (count - i) / 400))
	})
	const most = Array.reduce(out, 1e-6, (loudest, value) => larger(loudest, Math.abs(value)))
	return Float32Array.from(out, value => (value * peak) / most)
}

export function hump(t: number, until: number, fades: number) {
	return t < until ? (t / until) ** 2 : Math.exp(-(t - until) / fades)
}

export function fragments(
	r: () => number,
	count: number,
	from: number,
	to: number,
	band: readonly [number, number],
	decay: number
) {
	const pieces = Array.makeBy(count, () => ({
		at: from + (to - from) * Math.abs(r()) ** 1.5,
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
export function wave(
	seconds: number,
	peak: number,
	seed: number,
	make: (r: () => number) => (t: number, u: number) => number
) {
	const r = prng(seed)
	forRange(0, 9, () => {
		r()
	})
	const n = Math.floor(seconds * SR)
	const sample = make(r)
	const out = new Float32Array(n)
	forRange(0, n, i => {
		out[i] = sample(i / SR, i / n)
	})
	return finish(out, peak, 1.25)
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
	const phase = MutableRef.make(0)
	return (t: number) => {
		phase.current += (TAU * (low + high * Math.exp(-t / falls))) / SR
		return Math.sin(phase.current)
	}
}

// Something hard drawn over something rough, as hard as it is pressed: a pencil on paper, a claw on stone.
export function scratch(r: () => number, f: number) {
	const low = makeSvf(f, 2)
	const high = makeSvf(f * 2.1, 1.6)
	const grain = MutableRef.make(0)
	return (press: number, speed = 1) => {
		grain.current += (r() - grain.current) * 0.16
		const noise = r() * (0.35 + 2.2 * Math.abs(grain.current))
		return (low.bpDyn(noise, f * speed, 2) + high.bpDyn(noise, f * 2.1 * speed, 1.6) * 0.6) * press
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
