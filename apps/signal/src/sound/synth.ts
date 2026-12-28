// Frozen procedural fight sound synthesiser (lab/sound/kept/4/sound.js).
// Pure deterministic synthesis into mono 44.1 kHz Float32Arrays; all frequencies, timings and gains preserved verbatim.
import {Array, MutableRef, Number, Schema} from 'effect'

import {clamp, forRange, larger, smaller} from '#rules/math.ts'

const BARS = [
	[1, 0.5, 0.05],
	[1.47, 0.5, 0.042],
	[2.38, 0.42, 0.03],
	[3.61, 0.3, 0.02]
] as const

export const SR = 44_100
export const VARIATIONS = 4
const TAU = Math.PI * 2

export type SoundKind = typeof SoundKind.Type
export const SoundKind = Schema.Literals([
	'being_hit',
	'bite',
	'block',
	'broken',
	'charge',
	'dash',
	'dashend',
	'die',
	'dry',
	'hook',
	'ink_enter',
	'ink_exit',
	'jump',
	'land',
	'land_cloth',
	'land_cloth_full',
	'land_cloth_heavy',
	'land_iron',
	'land_stone',
	'letgo',
	'miss',
	'parry',
	'red_warn',
	'scrape',
	'slam',
	'step_grass',
	'step_leaves',
	'step_sand',
	'step_stone',
	'step_water',
	'step_wood',
	'swing_heavy',
	'swing_light',
	'wave_break',
	'wave_hit',
	'wave_run',
	'white_warn'
])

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

function jit(rng: () => number, amount = 0.08) {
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

function sumModes(modes: readonly (readonly [number, number, number])[], t: number) {
	const sum = MutableRef.make(0)
	for (const mode of modes) sum.current += Math.sin(TAU * mode[0] * t) * Math.exp(-t / mode[1]) * mode[2]
	return sum.current
}

function makeDualPhase(dur: number) {
	const n = Math.floor(dur * SR)
	return {n, out: new Float32Array(n), p1: MutableRef.make(0), p2: MutableRef.make(0)}
}

function finish(buf: Float32Array<ArrayBuffer>, targetPeak = 0.72, drive = 1.15) {
	const out = Float32Array.from(buf)
	const fade = Number.min(buf.length, Math.floor(SR * 0.002))
	forRange(0, fade, index => {
		const at = Number.decrement(buf.length) - index
		out[at] = (out[at] ?? 0) * (index / fade)
	})
	const peak = MutableRef.make(0)
	forRange(0, buf.length, index => {
		const y = Math.tanh((out[index] ?? 0) * drive)
		out[index] = y
		const amp = Math.abs(y)
		if (amp > peak.current) peak.current = amp
	})
	if (peak.current > 1e-6) {
		const gain = targetPeak / peak.current
		forRange(0, buf.length, index => {
			out[index] = (out[index] ?? 0) * gain
		})
	}
	return out
}

// A sound of the hook, told moment by moment.
function sampled(seconds: number, peak: number, at: (t: number) => number) {
	const count = Math.floor(seconds * SR)
	const out = new Float32Array(count)
	forRange(0, count, i => {
		out[i] = Math.tanh(at(i / SR) * Number.min(1, (count - i) / 400))
	})
	const most = Array.reduce(out, 1e-6, (loudest, value) => larger(loudest, Math.abs(value)))
	return Float32Array.from(out, value => (value * peak) / most)
}

function hump(t: number, until: number, fades: number) {
	return t < until ? (t / until) ** 2 : Math.exp(-(t - until) / fades)
}

function fragments(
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

function ringing(t: number, f: number) {
	const sum = MutableRef.make(0)
	for (const bar of BARS) {
		if (t < bar[2] * 7) sum.current += Math.sin(TAU * f * bar[0] * t) * bar[1] * Math.exp(-t / bar[2])
	}
	return sum.current
}
function wave(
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

export const SOUNDS: Record<SoundKind, (variant: number) => Float32Array<ArrayBuffer>> = {
	being_hit(v) {
		const r = prng(707 + v * 997)
		const n = Math.floor(0.245 * jit(r, 0.07) * SR)
		const out = new Float32Array(n)
		const fSub0 = 152 * jit(r, 0.06)
		const fSub1 = 64 * jit(r, 0.05)
		const fCav1 = 565 * jit(r, 0.06)
		const fCav2 = 815 * jit(r, 0.06)
		const svBody = makeSvf(710 * jit(r, 0.07), 1.45)
		const svCrack = makeSvf(1080 * jit(r, 0.07), 1.8)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const atk = 1 - Math.exp(-t / 0.0024)
			const f = fSub1 + (fSub0 - fSub1) * Math.exp(-t / 0.032)
			ph.current += (TAU * f) / SR
			const sub = Math.sin(ph.current) * atk * Math.exp(-t / 0.082) * 0.62
			const cav =
				(Math.sin(TAU * fCav1 * t) * Math.exp(-t / 0.072) * 0.78 +
					Math.sin(TAU * fCav2 * t) * Math.exp(-t / 0.052) * 0.46) *
				atk
			const w = r()
			const body = svBody.bp(w) * atk * Math.exp(-t / 0.068) * 1.45
			const crack = svCrack.bp(w) * atk * Math.exp(-t / 0.022) * 0.75
			out[i] = sub + cav + body + crack
		})
		return finish(out, 0.76, 1.35)
	},
	// The bite, and the pull behind it.
	bite(v) {
		const r = prng(1301 + v * 977)
		const pull = makeSvf(420, 1.1)
		const crack = makeSvf(3400, 1.4)
		const j = jit(r, 0.05)
		return sampled(
			0.62,
			0.6,
			t =>
				(Math.sin(TAU * 1870 * j * t) * 0.5 + Math.sin(TAU * 2930 * j * t) * 0.3) * Math.exp(-t / 0.028) +
				Math.sin(TAU * (150 - 420 * smaller(t, 0.15)) * t) * Math.exp(-t / 0.05) +
				(crack.bp(r()) / 1.4) * Math.exp(-t / 0.008) +
				(pull.bpDyn(r(), 420 + 1500 * smaller(t / 0.4, 1)) / 1.1) * hump(t, 0.34, 0.09) * 1.9
		)
	},
	block(v) {
		const r = prng(404 + v * 997)
		const n = Math.floor(0.092 * jit(r, 0.07) * SR)
		const out = new Float32Array(n)
		const f1 = 520 * jit(r, 0.06)
		const f2 = 1040 * jit(r, 0.06)
		const f3 = 1640 * jit(r, 0.06)
		const f4 = 2420 * jit(r, 0.06)
		const svClack = makeSvf(1950 * jit(r, 0.08), 2.2)
		const p0 = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			p0.current += (TAU * (92 + 68 * Math.exp(-t / 0.008))) / SR
			const stop = Math.sin(p0.current) * Math.exp(-t / 0.02) * 0.26
			const iron =
				Math.sin(TAU * f1 * t) * Math.exp(-t / 0.022) * 0.34 +
				Math.sin(TAU * f2 * t) * Math.exp(-t / 0.019) * 0.52 +
				Math.sin(TAU * f3 * t) * Math.exp(-t / 0.016) * 0.62 +
				Math.sin(TAU * f4 * t) * Math.exp(-t / 0.013) * 0.42
			const clack = svClack.bp(r()) * Math.exp(-t / 0.009) * 1.5
			out[i] = stop + iron + clack
		})
		return finish(out, 0.68, 1.35)
	},
	broken(v) {
		const r = prng(1313 + v * 997)
		const n = Math.floor(0.24 * jit(r, 0.06) * SR)
		const out = new Float32Array(n)
		const fCr1 = 760 * jit(r, 0.07)
		const fCr2 = 1480 * jit(r, 0.07)
		const svCrack = makeSvf(1580 * jit(r, 0.08), 1.4)
		const svDust = makeSvf(2850, 1.4)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			ph.current += (TAU * (52 + 90 * Math.exp(-t / 0.024))) / SR
			const sub = Math.sin(ph.current) * Math.exp(-t / 0.072) * 0.52
			const stone =
				Math.sin(TAU * fCr1 * t) * Math.exp(-t / 0.052) * 0.55 + Math.sin(TAU * fCr2 * t) * Math.exp(-t / 0.036) * 0.42
			const c1 = svCrack.bp(r()) * Math.exp(-t / 0.032) * 1.35
			const c2 = t > 0.035 ? svDust.bp(r()) * Math.exp(-(t - 0.035) / 0.044) * 0.92 : 0
			out[i] = sub + stone + c1 + c2
		})
		return finish(out, 0.72, 1.3)
	},
	charge(v) {
		const r = prng(1010 + v * 997)
		const dur = 0.92
		const buf = makeDualPhase(dur)
		const svGrind = makeSvf(620, 3)
		const svAir = makeSvf(1400, 1.8)
		forRange(0, buf.n, i => {
			const t = i / SR
			const u = t / dur
			const env = clamp(t / 0.08) * (1 - clamp((t - 0.84) / 0.08)) * (0.3 + 0.7 * u * u)
			const f = (260 + 380 * u * u) * jit(r, 0.002)
			buf.p1.current += (TAU * f) / SR
			buf.p2.current += (TAU * (f * 2.02)) / SR
			const strain =
				(Math.sin(buf.p1.current) * 0.32 + Math.sin(buf.p2.current) * 0.42) * (0.75 + 0.25 * Math.sin(t * 36))
			const w = r()
			const grit = svGrind.bpDyn(w, 580 + 1450 * u * u, 3.2) * 1.15
			const breath = svAir.bpDyn(w, 1050 + 2100 * u, 1.7) * 0.48
			buf.out[i] = (strain + grit + breath) * env
		})
		return finish(buf.out, 0.58, 1.22)
	},
	dash(v) {
		const r = prng(1515 + v * 997)
		const dur = 0.17 * jit(r, 0.07)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const svWind = makeSvf(620, 1.2)
		const svSnap = makeSvf(2900 * jit(r, 0.08), 1.6)
		forRange(0, n, i => {
			const t = i / SR
			const u = t / dur
			const wind =
				svWind.bpDyn(r(), 420 + 1150 * (1 - u), 1.2) * (1 - Math.exp(-t / 0.008)) * Math.exp(-t / 0.058) * 0.95
			const s1 = t > 0.012 ? svSnap.bp(r()) * Math.exp(-(t - 0.012) / 0.009) * 0.72 : 0
			const s2 = t > 0.036 ? svSnap.hp(r()) * Math.exp(-(t - 0.036) / 0.007) * 0.42 : 0
			out[i] = wind + s1 + s2
		})
		return finish(out, 0.52, 1.15)
	},
	dashend(v) {
		const r = prng(1616 + v * 997)
		const n = Math.floor(0.12 * jit(r, 0.08) * SR)
		const out = new Float32Array(n)
		const svSkid = makeSvf(1900 * jit(r, 0.09), 1.7)
		const svLo = makeSvf(320, 1.1)
		forRange(0, n, i => {
			const t = i / SR
			const env = (1 - Math.exp(-t / 0.008)) * Math.exp(-t / 0.036)
			const w = r()
			out[i] = (svSkid.bp(w) * 0.9 + svLo.lp(w) * 0.45) * env
		})
		return finish(out, 0.36, 1.1)
	},
	die(v) {
		const r = prng(1414 + v * 997)
		const dur = 0.56 * jit(r, 0.05)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const svInk = makeSvf(750, 1.3)
		const svClat = makeSvf(1650, 2)
		const svBody = makeSvf(820, 1.4)
		const fHol = 640 * jit(r, 0.06)
		const fTongs = 1380 * jit(r, 0.06)
		const p0 = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const u = t / dur
			p0.current += (TAU * (38 + 86 * Math.exp(-t / 0.045))) / SR
			const thud = Math.sin(p0.current) * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.13) * 0.58
			const hol =
				Math.sin(TAU * fHol * t) * Math.exp(-t / 0.085) * 0.55 +
				svBody.bp(r()) * (1 - Math.exp(-t / 0.005)) * Math.exp(-t / 0.095) * 1.15
			const clat =
				t > 0.065
					? (Math.sin(TAU * fTongs * (t - 0.065)) * 0.45 + svClat.bp(r()) * 1.05) * Math.exp(-(t - 0.065) / 0.075)
					: 0
			const inkEnv = Math.sin(Math.PI * clamp(u)) ** 1.15 * Math.exp(-t / 0.3)
			const ink = svInk.bpDyn(r(), 1350 * Math.exp(-t * 2.6) + 520, 1.35) * inkEnv * 1.15
			out[i] = thud + hol + clat + ink
		})
		return finish(out, 0.74, 1.3)
	},
	dry(v) {
		const r = prng(2111 + v * 977)
		const c = makeSvf(3100, 2.4)
		const j = jit(r, 0.05)
		return sampled(
			0.07,
			0.3,
			t =>
				(c.bpDyn(r(), 3100 * j, 2.4) / 2.4) * Math.exp(-t / 0.004) +
				Math.sin(TAU * 1240 * j * t) * Math.exp(-t / 0.009) * 0.5 +
				(c.bpDyn(r(), 1900 * j, 3) / 3) * Math.exp(-(((t - 0.028) / 0.004) ** 2)) * 0.7
		)
	},
	hook(v) {
		const r = prng(911 + v * 977)
		const air = makeSvf(900, 2.2)
		const reel = makeSvf(2600, 5)
		const j = jit(r, 0.06)
		return sampled(
			0.2,
			0.4,
			t =>
				(air.bpDyn(r(), (900 + 5200 * t) * j) / 2.2) * hump(t, 0.02, 0.05) +
				(reel.bpDyn(r(), 2600 * j) / 5) * (Math.sin(TAU * 62 * t) > 0.2 ? 0.5 : 0.1) * Math.exp(-t / 0.07)
		)
	},
	ink_enter(v) {
		const r = prng(2707 + v * 997)
		const dur = 0.32
		const buf = makeDualPhase(dur)
		const svFold = makeSvf(720, 1.5)
		forRange(0, buf.n, i => {
			const t = i / SR
			const u = t / dur
			buf.p1.current += (TAU * (68 - 28 * u)) / SR
			buf.p2.current += (TAU * (620 - 140 * u)) / SR
			const env = (1 - Math.exp(-t / 0.016)) * Math.exp(-t / 0.145)
			buf.out[i] =
				(Math.sin(buf.p1.current) * 0.45 +
					Math.sin(buf.p2.current) * 0.38 +
					svFold.bpDyn(r(), 980 - 440 * u, 1.45) * 1.15) *
				env
		})
		return finish(buf.out, 0.56, 1.18)
	},
	ink_exit(v) {
		const r = prng(2808 + v * 997)
		const dur = 0.18
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const sv = makeSvf(1600, 1.3)
		forRange(0, n, i => {
			const u = i / SR / dur
			out[i] = sv.bpDyn(r(), 550 + 2400 * u, 1.4) * Math.sin(Math.PI * u ** 0.65)
		})
		return finish(out, 0.34, 1.1)
	},
	jump(v) {
		const r = prng(1717 + v * 997)
		const dur = 0.135 * jit(r, 0.07)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const svLift = makeSvf(800, 1.3)
		const svTap = makeSvf(1400 * jit(r, 0.08), 1.8)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const u = t / dur
			ph.current += (TAU * (95 + 75 * u)) / SR
			const push = Math.sin(ph.current) * Math.exp(-t / 0.022) * 0.42
			const tap = svTap.bp(r()) * Math.exp(-t / 0.011) * 0.65
			const lift = svLift.bpDyn(r(), 460 + 980 * u, 1.3) * Math.sin(Math.PI * u) * 0.62
			out[i] = push + tap + lift
		})
		return finish(out, 0.42, 1.1)
	},
	land(v) {
		const r = prng(1818 + v * 997)
		const n = Math.floor(0.15 * jit(r, 0.07) * SR)
		const out = new Float32Array(n)
		const fStone = 760 * jit(r, 0.07)
		const svStone = makeSvf(1280 * jit(r, 0.08), 1.4)
		const svCloak = makeSvf(820, 1.2)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			ph.current += (TAU * (56 + 84 * Math.exp(-t / 0.016))) / SR
			const thud = Math.sin(ph.current) * Math.exp(-t / 0.04) * 0.52
			const heel = Math.sin(TAU * fStone * t) * Math.exp(-t / 0.024) * 0.45
			const grit = svStone.bp(r()) * Math.exp(-t / 0.026) * 1.15
			const cloak = t > 0.016 ? svCloak.bp(r()) * Math.exp(-(t - 0.016) / 0.052) * 0.78 : 0
			out[i] = thud + heel + grit + cloak
		})
		return finish(out, 0.56, 1.22)
	},
	land_cloth(v) {
		const r = prng(101 + v * 997)
		const n = Math.floor(0.165 * jit(r, 0.08) * SR)
		const out = new Float32Array(n)
		const fBody0 = 190 * jit(r, 0.07)
		const fBody1 = 84 * jit(r, 0.06)
		const fRip = 1520 * jit(r, 0.1)
		const fSnap = 2550 * jit(r, 0.09)
		const svRip = makeSvf(fRip, 1.35)
		const svMid = makeSvf(1040 * jit(r, 0.08), 1.15)
		const svSnap = makeSvf(fSnap, 1.8)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const envAtk = 1 - Math.exp(-t / 0.0014)
			const f = fBody1 + (fBody0 - fBody1) * Math.exp(-t / 0.018)
			ph.current += (TAU * f) / SR
			const body = Math.sin(ph.current) * Math.exp(-t / 0.036) * 0.34
			const w = r()
			const ripEnv = envAtk * Math.exp(-t / 0.044) * (0.76 + 0.24 * Math.sin(t * 215 + v))
			const rip = svRip.bp(w) * ripEnv * 1.55
			const mid = svMid.bp(w) * envAtk * Math.exp(-t / 0.042) * 1.5
			const snap = svSnap.bp(r()) * Math.exp(-t / 0.01) * 0.42
			out[i] = body + rip + mid + snap
		})
		return finish(out, 0.69, 1.25)
	},
	land_cloth_full(v) {
		const r = prng(161 + v * 997)
		const n = Math.floor(0.34 * jit(r, 0.06) * SR)
		const out = new Float32Array(n)
		const fBody0 = 138 * jit(r, 0.06)
		const fBody1 = 48 * jit(r, 0.05)
		const fStone = 620 * jit(r, 0.06)
		const fIron = 1180 * jit(r, 0.06)
		const svRip = makeSvf(1180 * jit(r, 0.09), 1.15)
		const svLoMid = makeSvf(740 * jit(r, 0.08), 1.1)
		const svTear = makeSvf(2100 * jit(r, 0.09), 1.5)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const envAtk = 1 - Math.exp(-t / 0.0016)
			const f = fBody1 + (fBody0 - fBody1) * Math.exp(-t / 0.042)
			ph.current += (TAU * f) / SR
			const body = (Math.sin(ph.current) * 0.72 + Math.sin(ph.current * 2) * 0.28) * Math.exp(-t / 0.105)
			const core =
				(Math.sin(TAU * fStone * t) * Math.exp(-t / 0.068) * 0.5 +
					Math.sin(TAU * fIron * t) * Math.exp(-t / 0.048) * 0.34) *
				envAtk
			const w = r()
			const rip = svRip.bp(w) * envAtk * Math.exp(-t / 0.095) * (0.7 + 0.3 * Math.sin(t * 140 + v)) * 1.65
			const loMid = svLoMid.bp(w) * envAtk * Math.exp(-t / 0.092) * 1.5
			const tear2 =
				t > 0.045 ? svTear.bp(r()) * (1 - Math.exp(-(t - 0.045) / 0.003)) * Math.exp(-(t - 0.045) / 0.072) * 0.95 : 0
			out[i] = body + core + rip + loMid + tear2
		})
		return finish(out, 0.82, 1.45)
	},
	land_cloth_heavy(v) {
		const r = prng(131 + v * 997)
		const n = Math.floor(0.245 * jit(r, 0.07) * SR)
		const out = new Float32Array(n)
		const fBody0 = 155 * jit(r, 0.06)
		const fBody1 = 62 * jit(r, 0.06)
		const fPunch = 680 * jit(r, 0.07)
		const svRip = makeSvf(1320 * jit(r, 0.09), 1.25)
		const svMid = makeSvf(880 * jit(r, 0.08), 1.15)
		const svSnap = makeSvf(2250 * jit(r, 0.09), 1.6)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const envAtk = 1 - Math.exp(-t / 0.0018)
			const f = fBody1 + (fBody0 - fBody1) * Math.exp(-t / 0.028)
			ph.current += (TAU * f) / SR
			const body = (Math.sin(ph.current) * 0.58 + Math.sin(ph.current * 2) * 0.22) * Math.exp(-t / 0.068)
			const punch = Math.sin(TAU * fPunch * t) * Math.exp(-t / 0.038) * 0.4
			const w = r()
			const ripEnv = envAtk * Math.exp(-t / 0.068) * (0.72 + 0.28 * Math.sin(t * 165 + v))
			const rip = svRip.bp(w) * ripEnv * 1.55
			const mid = svMid.bp(w) * envAtk * Math.exp(-t / 0.064) * 1.55
			const tear2 = t > 0.032 ? svSnap.bp(r()) * Math.exp(-(t - 0.032) / 0.038) * 0.58 : 0
			out[i] = body + punch + rip + mid + tear2
		})
		return finish(out, 0.77, 1.35)
	},
	land_iron(v) {
		const r = prng(303 + v * 997)
		const n = Math.floor(0.21 * jit(r, 0.08) * SR)
		const out = new Float32Array(n)
		const base = 710 * jit(r, 0.06)
		const modes: readonly (readonly [number, number, number])[] = [
			[base, 0.075, 0.55],
			[base * 2.13, 0.058, 0.48],
			[base * 3.68, 0.042, 0.36],
			[base * 5.42, 0.026, 0.24]
		]
		const svClank = makeSvf(2400 * jit(r, 0.08), 2.2)
		forRange(0, n, i => {
			const t = i / SR
			const hit = svClank.bp(r()) * Math.exp(-t / 0.011) * 1.1
			const low = Math.sin(TAU * (85 + 65 * Math.exp(-t / 0.01)) * t) * Math.exp(-t / 0.03) * 0.35
			out[i] = sumModes(modes, t) + hit + low
		})
		return finish(out, 0.7, 1.25)
	},
	land_stone(v) {
		const r = prng(202 + v * 997)
		const n = Math.floor(0.165 * jit(r, 0.08) * SR)
		const out = new Float32Array(n)
		const m1 = 890 * jit(r, 0.08)
		const m2 = 1780 * jit(r, 0.08)
		const m3 = 2960 * jit(r, 0.08)
		const svGrit = makeSvf(3100 * jit(r, 0.1), 1.4)
		const svCrack = makeSvf(1450 * jit(r, 0.08), 1.8)
		const p0 = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const f0 = 56 + 95 * Math.exp(-t / 0.012)
			p0.current += (TAU * f0) / SR
			const thump = Math.sin(p0.current) * Math.exp(-t / 0.032) * 0.45
			const modes =
				Math.sin(TAU * m1 * t) * Math.exp(-t / 0.028) * 0.5 +
				Math.sin(TAU * m2 * t) * Math.exp(-t / 0.02) * 0.42 +
				Math.sin(TAU * m3 * t) * Math.exp(-t / 0.014) * 0.3
			const crack = svCrack.bp(r()) * Math.exp(-t / 0.016) * 1.15
			const grit = svGrit.bp(r()) * (1 - Math.exp(-t / 0.003)) * Math.exp(-t / 0.055) * 0.55
			out[i] = thump + modes + crack + grit
		})
		return finish(out, 0.7, 1.35)
	},
	// The rope cracks and the wind has him until he comes down.
	letgo(v) {
		const r = prng(1709 + v * 977)
		const gust = makeSvf(380, 1.3)
		const crack = makeSvf(2900, 1.2)
		const wind = makeSvf(520, 0.9)
		const j = jit(r, 0.06)
		return sampled(
			1.75,
			0.74,
			t =>
				(crack.bpDyn(r(), 2900 * j) / 1.2) * Math.exp(-t / 0.011) * 1.5 +
				Math.sin(TAU * (210 * j - 500 * smaller(t, 0.2)) * t) * Math.exp(-t / 0.06) * 0.7 +
				(gust.bpDyn(r(), 380 + 1500 * Math.exp(-(((t - 0.2) / 0.17) ** 2))) / 1.3) * hump(t, 0.16, 0.2) * 1.5 +
				(wind.bpDyn(r(), (520 + 240 * Math.sin(TAU * 1.7 * t + v) + 380 * t) * j) / 0.9) *
					smaller(1, t / 0.3) *
					Math.exp(-larger(0, Number.decrement(t)) / 0.25) *
					0.55
		)
	},
	miss(v) {
		const r = prng(606 + v * 997)
		const dur = 0.26 * jit(r, 0.07)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const svAir = makeSvf(900, 1.3)
		const svEdge = makeSvf(1650, 2.2)
		const svRib = makeSvf(2300, 2)
		const fStart = 580 * jit(r, 0.08)
		const fPeak = 1480 * jit(r, 0.08)
		const fEnd = 480 * jit(r, 0.08)
		forRange(0, n, i => {
			const t = i / SR
			const u = t / dur
			const env = Math.sin(Math.PI * u ** 0.72) ** 1.65
			const fc = u < 0.32 ? fStart + ((fPeak - fStart) * u) / 0.32 : fPeak + ((fEnd - fPeak) * (u - 0.32)) / 0.68
			const w = r()
			const air = svAir.bpDyn(w, fc, 1.25) * env * 1.35
			const edge = svEdge.bpDyn(w, fc * 1.45, 2.5) * env * 0.42
			const ribEnv = u > 0.4 ? Math.sin((Math.PI * (u - 0.4)) / 0.6) * (0.6 + 0.4 * Math.sin(t * 95)) : 0
			const rib = svRib.bp(r()) * ribEnv * 0.26
			out[i] = air + edge + rib
		})
		return finish(out, 0.58, 1.15)
	},
	parry(v) {
		const r = prng(505 + v * 997)
		const n = Math.floor(0.38 * jit(r, 0.05) * SR)
		const out = new Float32Array(n)
		const fBase = 2380 * jit(r, 0.045)
		const modes: readonly (readonly [number, number, number])[] = [
			[fBase, 0.145, 0.58],
			[fBase * 1.518, 0.125, 0.48],
			[fBase * 2.245, 0.095, 0.34],
			[fBase * 2.91, 0.068, 0.22]
		]
		const crackAt = 0.058 * jit(r, 0.06)
		const svPing = makeSvf(4600 * jit(r, 0.06), 3)
		const svTear1 = makeSvf(3400 * jit(r, 0.08), 1.2)
		const svTear2 = makeSvf(5900 * jit(r, 0.08), 1.6)
		const pSub = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const contact = svPing.bp(r()) * Math.exp(-t / 0.005) * 0.9
			const crack = MutableRef.make(0)
			if (t >= crackAt) {
				const tc = t - crackAt
				const atk = 1 - Math.exp(-tc / 0.0012)
				const jag = 0.65 + 0.35 * Math.sin(tc * 340) * Math.cos(tc * 590 + v)
				const w = r()
				const tear = (svTear1.bp(w) * 1.15 + svTear2.bp(w) * 0.95) * atk * Math.exp(-tc / 0.058) * jag
				const snap = svTear2.hp(r()) * Math.exp(-tc / 0.007) * 0.75
				pSub.current += (TAU * (44 + 66 * Math.exp(-tc / 0.018))) / SR
				const sub = Math.sin(pSub.current) * atk * Math.exp(-tc / 0.055) * 0.34
				crack.current = tear + snap + sub
			}
			out[i] = sumModes(modes, t) + contact + crack.current
		})
		return finish(out, 0.83, 1.22)
	},
	red_warn(v) {
		const r = prng(1111 + v * 997)
		const dur = 0.29 * jit(r, 0.06)
		const buf = makeDualPhase(dur)
		const svSaw = makeSvf(1250, 3.2)
		const svCrack = makeSvf(3100, 1.8)
		forRange(0, buf.n, i => {
			const t = i / SR
			const u = t / dur
			const f = (460 + 340 * u) * (1 + 0.015 * Math.sin(t * 140))
			buf.p1.current += (TAU * f) / SR
			buf.p2.current += (TAU * f * (1414 / 1000)) / SR
			const env = (1 - Math.exp(-t / 0.008)) * Math.exp(-t / 0.14)
			const metal = (Math.tanh(Math.sin(buf.p1.current) * 2.2) * 0.44 + Math.sin(buf.p2.current) * 0.38) * env
			const scrape = svSaw.bpDyn(r(), 820 + 1450 * u, 3.3) * env * 1.05
			const snap = svCrack.bp(r()) * Math.exp(-t / 0.014) * 0.78
			buf.out[i] = metal + scrape + snap
		})
		return finish(buf.out, 0.66, 1.3)
	},
	scrape(v) {
		const r = prng(2020 + v * 997)
		const dur = 0.11 * jit(r, 0.09)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const sv1 = makeSvf(2400 * jit(r, 0.1), 3.4)
		const sv2 = makeSvf(4400 * jit(r, 0.1), 2.8)
		forRange(0, n, i => {
			const t = i / SR
			const env = Math.sin((Math.PI * t) / dur) * (0.7 + 0.3 * Math.sin(t * 260))
			const w = r()
			out[i] = (sv1.bp(w) * 0.9 + sv2.bp(w) * 0.65) * env
		})
		return finish(out, 0.38, 1.15)
	},
	slam(v) {
		const r = prng(1919 + v * 997)
		const n = Math.floor(0.34 * jit(r, 0.06) * SR)
		const out = new Float32Array(n)
		const fSlab1 = 680 * jit(r, 0.07)
		const fSlab2 = 1220 * jit(r, 0.07)
		const svCrack = makeSvf(1450 * jit(r, 0.08), 1.25)
		const svGravel = makeSvf(2850, 1.35)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			ph.current += (TAU * (36 + 108 * Math.exp(-t / 0.028))) / SR
			const sub = Math.sin(ph.current) * (1 - Math.exp(-t / 0.002)) * Math.exp(-t / 0.105) * 0.65
			const slab =
				Math.sin(TAU * fSlab1 * t) * Math.exp(-t / 0.068) * 0.62 +
				Math.sin(TAU * fSlab2 * t) * Math.exp(-t / 0.046) * 0.42
			const crack = svCrack.bp(r()) * Math.exp(-t / 0.044) * 1.55
			const gravel = svGravel.bp(r()) * (1 - Math.exp(-t / 0.01)) * Math.exp(-t / 0.105) * 0.92
			out[i] = sub + slab + crack + gravel
		})
		return finish(out, 0.78, 1.38)
	},
	step_grass(v) {
		const r = prng(2505 + v * 997)
		const dur = 0.095 * jit(r, 0.08)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const sv = makeSvf(1550 * jit(r, 0.09), 1.1)
		const svLo = makeSvf(220, 1.2)
		forRange(0, n, i => {
			const env = Math.sin(Math.PI * (i / SR / dur) ** 0.75) ** 1.5
			const w = r()
			out[i] = (sv.bp(w) * 0.78 + svLo.lp(w) * 0.55) * env
		})
		return finish(out, 0.27, 1.05)
	},
	step_leaves(v) {
		const r = prng(2303 + v * 997)
		const n = Math.floor(0.115 * jit(r, 0.08) * SR)
		const out = new Float32Array(n)
		const sv1 = makeSvf(2800 * jit(r, 0.1), 1.5)
		const sv2 = makeSvf(5400 * jit(r, 0.1), 1.8)
		const peaks = Array.map([0.006, 0.022, 0.044, 0.068], p => p * jit(r, 0.12))
		forRange(0, n, i => {
			const t = i / SR
			const gain = MutableRef.make(0)
			forRange(0, peaks.length, k => {
				const dt = t - (peaks[k] ?? 0)
				if (dt >= 0) gain.current += Math.exp(-dt / 0.011) * (1 - k * 0.16)
			})
			const w = r()
			out[i] = (sv1.bp(w) * 0.85 + sv2.bp(w) * 0.72) * gain.current
		})
		return finish(out, 0.3, 1.15)
	},
	step_sand(v) {
		const r = prng(2404 + v * 997)
		const dur = 0.11 * jit(r, 0.08)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const sv = makeSvf(2600 * jit(r, 0.09), 1)
		const svLo = makeSvf(680, 1.1)
		forRange(0, n, i => {
			const env = Math.sin(Math.PI * (i / SR / dur) ** 0.8) ** 1.4
			const w = r()
			out[i] = (sv.bp(w) * 0.85 + svLo.lp(w) * 0.35) * env
		})
		return finish(out, 0.28, 1.05)
	},
	step_stone(v) {
		const r = prng(2101 + v * 997)
		const n = Math.floor(0.068 * jit(r, 0.09) * SR)
		const out = new Float32Array(n)
		const svClick = makeSvf(1650 * jit(r, 0.1), 1.9)
		const svGrit = makeSvf(3400 * jit(r, 0.1), 1.6)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			ph.current += (TAU * (82 + 70 * Math.exp(-t / 0.008))) / SR
			out[i] =
				Math.sin(ph.current) * Math.exp(-t / 0.018) * 0.55 +
				svClick.bp(r()) * Math.exp(-t / 0.01) * 0.95 +
				svGrit.bp(r()) * Math.exp(-t / 0.016) * 0.38
		})
		return finish(out, 0.3, 1.15)
	},
	step_water(v) {
		const r = prng(2202 + v * 997)
		const dur = 0.125 * jit(r, 0.08)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const svSpl = makeSvf(3200 * jit(r, 0.1), 1.2)
		const svHi = makeSvf(5600, 1.5)
		const fBub0 = 620 * jit(r, 0.12)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const t = i / SR
			const u = t / dur
			ph.current += (TAU * fBub0 * (1 + 1.4 * u)) / SR
			const bub = Math.sin(ph.current) * Math.exp(-Math.abs(t - 0.022) / 0.014) * 0.35
			const env = (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.038) * (0.7 + 0.3 * Math.sin(t * 180 + v))
			const w = r()
			out[i] = bub + (svSpl.bp(w) * 0.85 + svHi.bp(w) * 0.62) * env
		})
		return finish(out, 0.32, 1.1)
	},
	step_wood(v) {
		const r = prng(2606 + v * 997)
		const n = Math.floor(0.088 * jit(r, 0.08) * SR)
		const out = new Float32Array(n)
		const f1 = 210 * jit(r, 0.07)
		const f2 = 640 * jit(r, 0.07)
		const f3 = 1220 * jit(r, 0.07)
		const svTap = makeSvf(1380 * jit(r, 0.09), 1.6)
		forRange(0, n, i => {
			const t = i / SR
			const hollow =
				Math.sin(TAU * f1 * t) * Math.exp(-t / 0.024) * 0.36 +
				Math.sin(TAU * f2 * t) * Math.exp(-t / 0.022) * 0.62 +
				Math.sin(TAU * f3 * t) * Math.exp(-t / 0.014) * 0.38
			const tap = svTap.bp(r()) * Math.exp(-t / 0.012) * 1.05
			out[i] = hollow + tap
		})
		return finish(out, 0.32, 1.15)
	},
	swing_heavy(v) {
		const r = prng(909 + v * 997)
		const dur = 0.34 * jit(r, 0.07)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const svLo = makeSvf(480, 1.1)
		const svMid = makeSvf(1050, 1.6)
		const f0 = 460 * jit(r, 0.07)
		const f1 = 980 * jit(r, 0.07)
		const f2 = 380 * jit(r, 0.07)
		const ph = MutableRef.make(0)
		forRange(0, n, i => {
			const u = i / SR / dur
			const env = Math.sin(Math.PI * u ** 0.72) ** 1.55
			const fc = u < 0.38 ? f0 + ((f1 - f0) * u) / 0.38 : f1 + ((f2 - f1) * (u - 0.38)) / 0.62
			ph.current += (TAU * (74 + 54 * env)) / SR
			const w = r()
			out[i] =
				(svLo.bpDyn(w, fc, 1.15) * 1.25 + svMid.bpDyn(w, fc * 1.55, 1.9) * 0.65 + Math.sin(ph.current) * 0.18) * env
		})
		return finish(out, 0.62, 1.18)
	},
	swing_light(v) {
		const r = prng(808 + v * 997)
		const dur = 0.19 * jit(r, 0.08)
		const n = Math.floor(dur * SR)
		const out = new Float32Array(n)
		const sv = makeSvf(950, 1.4)
		const svHi = makeSvf(2100, 2.2)
		const f0 = 600 * jit(r, 0.09)
		const f1 = 1580 * jit(r, 0.09)
		const f2 = 520 * jit(r, 0.09)
		forRange(0, n, i => {
			const u = i / SR / dur
			const env = Math.sin(Math.PI * u ** 0.68) ** 1.6
			const fc = u < 0.35 ? f0 + ((f1 - f0) * u) / 0.35 : f1 + ((f2 - f1) * (u - 0.35)) / 0.65
			const w = r()
			out[i] = (sv.bpDyn(w, fc, 1.35) * 1.15 + svHi.bpDyn(w, fc * 1.5, 2.4) * 0.36) * env
		})
		return finish(out, 0.56, 1.12)
	},
	wave_break(v) {
		return wave(0.32, 0.74, 5061 + v * 997, r => {
			const crack = fragments(r, 24, 0.01, 0.2, [1500, 5200], 0.006)
			const edge = makeSvf(2300, 1.3)
			const f = 830 * jit(r, 0.05)
			return t =>
				ringing(t, f) * 0.9 +
				edge.bp(r()) *
					(Math.exp(-t / 0.012) +
						(t < 0.02 ? 0 : (1 - Math.exp(-(t - 0.02) / 0.003)) * Math.exp(-(t - 0.02) / 0.06) * 0.7)) *
					1.5 +
				crack(t) * 0.55
		})
	},
	wave_hit(v) {
		return wave(0.2, 0.7, 5031 + v * 997, r => {
			const cut = makeSvf(3100 * jit(r, 0.06), 1.6)
			const low = makeSvf(900, 1.2)
			const crack = fragments(r, 10, 0.004, 0.09, [1600, 4200], 0.004)
			return t => cut.bp(r()) * Math.exp(-t / 0.02) * 1.7 + low.bp(r()) * Math.exp(-t / 0.045) * 1.4 + crack(t) * 0.5
		})
	},
	wave_run(v) {
		return wave(0.36, 0.6, 5001 + v * 997, r => {
			const rip = makeSvf(2000, 1.3)
			const low = makeSvf(700, 1.2)
			const edge = makeSvf(3400, 5)
			const bite = makeSvf(1500, 1.2)
			const pitch = jit(r, 0.05)
			const phase = MutableRef.make(0)
			return (t, u) => {
				phase.current += (TAU * (70 + 160 * Math.exp(-t / 0.03))) / SR
				const white = r()
				const jag = 0.5 + 0.5 * Math.abs(Math.sin(t * 520 + v) * Math.sin(t * 211))
				return (
					bite.bp(r()) * Math.exp(-t / 0.012) * 1.3 +
					Math.sin(phase.current) * Math.exp(-t / 0.06) * 0.45 +
					(rip.bpDyn(white, (2700 - 1500 * u) * pitch, 1.3) * jag * 1.7 +
						low.bp(white) * 0.9 +
						edge.bpDyn(white, (4200 - 2200 * u) * pitch, 5) * 0.5) *
						smaller(1, t / 0.006) *
						(1 - u) ** 0.8
				)
			}
		})
	},
	white_warn(v) {
		const r = prng(1212 + v * 997)
		const n = Math.floor(0.16 * jit(r, 0.06) * SR)
		const out = new Float32Array(n)
		const f1 = 1620 * jit(r, 0.05)
		const f2 = 2590 * jit(r, 0.05)
		const sv = makeSvf(2800, 2.6)
		forRange(0, n, i => {
			const t = i / SR
			const env = (1 - Math.exp(-t / 0.003)) * Math.exp(-t / 0.054)
			const ping = (Math.sin(TAU * f1 * t) * 0.52 + Math.sin(TAU * f2 * t) * 0.36) * env
			const glint = sv.bp(r()) * Math.exp(-t / 0.014) * 0.62
			out[i] = ping + glint
		})
		return finish(out, 0.58, 1.18)
	}
}

export function renderSound(kind: SoundKind, variant = 0) {
	return SOUNDS[kind](Math.abs(Math.floor(variant)))
}
