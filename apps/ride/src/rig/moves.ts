// How he stands at a moment: an acted move out of the score, or running, flying and standing, worked out as he goes.
import {Array, Function, Number, Option, Predicate, Record, Schema, Tuple, pipe} from 'effect'

import {Acted, BASE, SCORES} from './score.ts'
import type {Stance, Way} from './score.ts'

import {clamp, lerp, smooth} from '#rules/math.ts'

const HABIT = 6.5
const FEET = ['z', 'y', 'p'] as const

const RISING: Change = {
	Lx: 0.44,
	Ly: 0.2,
	Lz: 0.16,
	Rx: -0.44,
	Ry: 0.06,
	Rz: -0.06,
	cP: -0.12,
	cY: 0.12,
	hP: 0.1,
	hy: 0.86,
	lp: 0.25,
	ly: 0.48,
	lz: 0.24,
	nP: -0.15,
	nY: 0.15,
	rp: 1.15,
	ry: 0.1,
	rz: -0.34,
	sx: -0.4,
	sy: -0.05,
	sz: -1
}
const HIGHEST: Change = {
	Lx: 0.48,
	Ly: 0.3,
	Lz: 0.1,
	Rx: -0.48,
	Ry: 0.22,
	Rz: 0,
	cP: 0.02,
	hP: 0.16,
	hy: 0.84,
	kn: 0.15,
	lp: 0.4,
	ly: 0.44,
	lz: 0.2,
	nP: 0,
	nY: 0.15,
	rp: 0.9,
	ry: 0.3,
	rz: -0.24,
	sx: -0.5,
	sy: 0.2,
	sz: -0.85
}
const FALLING: Change = {
	Lx: 0.5,
	Ly: 0.46,
	Lz: 0.02,
	Rx: -0.5,
	Ry: 0.42,
	Rz: -0.02,
	cP: 0,
	hP: 0.16,
	hy: 0.84,
	kn: 0.2,
	lp: -0.15,
	ly: 0.18,
	lz: 0.2,
	nP: 0.32,
	nY: 0.1,
	rp: 0.5,
	ry: 0.28,
	rz: -0.14,
	sx: -0.5,
	sy: 0.55,
	sz: -0.7
}
// The shield over his head for a friend to jump from.
const ROOF: Change = {
	Lx: 0.2,
	Ly: 0.5,
	Lz: 0.12,
	Rx: -0.1,
	Ry: 0.56,
	Rz: 0.08,
	cP: -0.08,
	eb: 0.5,
	hP: 0.1,
	hy: 0.66,
	kn: 0.25,
	lz: 0.22,
	nP: -0.35,
	nY: 0,
	rz: -0.24,
	sx: 1,
	sy: 0,
	sz: 0
}
const HEELS: Change = {
	Lx: 0.4,
	Ly: 0,
	Lz: 0.34,
	Rx: -0.48,
	Ry: -0.02,
	Rz: 0.06,
	cP: 0.24,
	cY: -0.2,
	hP: -0.2,
	hY: -0.35,
	hy: 0.63,
	hz: -0.1,
	lz: 0.42,
	nP: 0,
	nY: 0.4,
	rz: -0.12,
	sx: -0.6,
	sy: 0,
	sz: -0.8
}
const QUICK = {air: 16, brace: 26, idle: 11, run: 17} as const
const TAU = Math.PI * 2

export type Change = Partial<Stance>

const Own = Schema.Literals(['air', 'brace', 'idle', 'run'])

export type ActName = typeof ActName.Type
export const ActName = Schema.Union([Acted, Own])

export type Act = {
	// When the blow lands and when it is over; 0: as acted.
	readonly at: number
	readonly end: number
	// From which side he was hit, 0 from ahead.
	readonly from: number
	readonly hard: number
	readonly lean: readonly [number, number]
	readonly name: ActName
	readonly speed: number
	readonly t: number
	// How fast he goes up.
	readonly up: number
}

export const STANDING: Act = {at: 0, end: 0, from: 0, hard: 1, lean: [0, 0], name: 'idle', speed: 0, t: 0, up: 0}

// What stays with him from picture to picture.
export type Gait = {
	readonly isFlipped: boolean
	readonly own: number
	readonly phase: number
	// Seconds since he began to run, and since he stopped.
	readonly since: number
	readonly stopped: number
}

export type Stand = {readonly on: readonly [boolean, boolean]; readonly stance: Stance}

const EASES: Readonly<Record<Way, (t: number) => number>> = {
	both: t => t * t * (3 - 2 * t),
	i: t => t * t,
	l: t => t,
	o: t => 1 - (1 - t) ** 2.4
}

export function blend(a: Stance, b: Change, t: number): Stance {
	return Record.map(a, (value, key) => lerp(value, b[key] ?? value, t))
}

function isActed(name: ActName): name is Acted {
	return Array.contains(Acted.literals, name)
}

export function quickOf(name: ActName) {
	return isActed(name) ? SCORES[name].quick : QUICK[name]
}

// While the blade paints.
export function swings(act: Act) {
	if (!isActed(act.name)) return false
	const score = SCORES[act.name]
	const at = act.at === 0 ? score.at : act.at
	return act.t > at * score.swing[0] && act.t < at + score.swing[1]
}

function touched(act: Act, w: Stance, u: number, end: number) {
	// Thrown the way the blow went.
	if (act.name === 'hurt') {
		const c = Math.cos(act.from)
		const n = Math.sin(act.from)
		const f = (1 - u) ** 0.6
		return {
			...w,
			cP: BASE.cP + (w.cP - BASE.cP) * (0.35 + 0.65 * c),
			cR: w.cR + 0.4 * n * f,
			hP: BASE.hP + (w.hP - BASE.hP) * c,
			hR: w.hR + 0.42 * n * f,
			hx: w.hx - 0.14 * n * f,
			hz: w.hz * c,
			lx: w.lx + 0.12 * Number.max(0, -n) * f,
			lz: lerp(BASE.lz, w.lz, Math.abs(c)),
			nP: w.nP * c,
			nR: w.nR - 0.3 * n * f,
			rx: w.rx - 0.12 * Number.max(0, n) * f
		}
	}
	if (act.name === 'land') return blend(BASE, w, lerp(0.35, 1, clamp(act.hard)))
	if (act.name === 'down' && act.t > end) return {...w, cP: w.cP + 0.012 * Math.sin(act.t * 1.5)}
	if (act.name === 'dive' && act.t > end) {
		return {...w, ly: w.ly + 0.03 * Math.sin(act.t * 17), ry: w.ry - 0.03 * Math.sin(act.t * 17)}
	}
	if (act.name !== 'slide') return w
	return {
		...w,
		Ly: w.Ly + 0.06 * Math.sin(act.t * 5),
		Ry: w.Ry - 0.05 * Math.sin(act.t * 4.3),
		hR: w.hR + 0.1 * Math.sin(act.t * 3.1),
		hy: w.hy + 0.012 * Math.sin(act.t * 21)
	}
}

function acted(act: Act, name: Acted) {
	const score = SCORES[name]
	const end = act.end === 0 ? score.end : act.end
	const at = act.at === 0 ? score.at : act.at
	const after = 1 + (act.t - at) / Number.max(0.01, end - at)
	const before = act.t / (at === 0 ? end : at)
	const last = Option.match(Array.last(score.keys), {onNone: Function.constant(1), onSome: key => key.at})
	const u = clamp(at === 0 || act.t < at ? before : after, 0, last)
	const next = pipe(
		score.keys,
		Array.findFirstIndex((key, i) => i > 0 && u <= key.at),
		Option.getOrElse(() => Number.decrement(score.keys.length))
	)
	const b = score.keys[next]
	const a = score.keys[Number.decrement(next)]
	if (Predicate.isUndefined(a) || Predicate.isUndefined(b)) return {on: [true, true], stance: BASE} satisfies Stand
	const mixed = blend(a.pose, b.pose, EASES[b.way](clamp((u - a.at) / (b.at - a.at))))
	const isOn = Number.between(u, {maximum: score.on[1], minimum: score.on[0]})
	return {on: [isOn, isOn], stance: touched(act, mixed, u, end)} satisfies Stand
}

type Step = {readonly high: number; readonly isOn: boolean; readonly tip: number; readonly z: number}

// One run cycle for a foot: it stands from 0 to `stands`, going back under him just as fast as he goes ahead, then swings through.
function footAt(phase: number, long: number, stands: number, q: number) {
	const u = phase - Math.floor(phase)
	if (u < stands) {
		const t = u / stands
		const leaving = t > 0.55 ? ((t - 0.55) / 0.45) ** 1.5 * lerp(0.6, 1, q) : 0
		return {
			high: 0.09,
			isOn: true,
			tip: t < 0.18 ? -0.32 * q * (1 - t / 0.18) : leaving,
			z: long * (1 - 2 * t)
		} satisfies Step
	}
	const k = (u - stands) / (1 - stands)
	const e = k * k * (3 - 2 * k)
	return {
		high: 0.09 + Math.sin(Math.PI * k ** 0.72) * lerp(0.1, 0.46, q) + 0.06 * q * (1 - k),
		isOn: false,
		tip:
			k < 0.55
				? lerp(lerp(0.6, 1, q), 1.5 * q + 0.1, Number.min(1, k * 4)) * (1 - k * 0.4)
				: lerp(0.85 * q, -0.32 * q, (k - 0.55) / 0.45),
		z: lerp(-long, long, lerp(k, e, 0.7))
	} satisfies Step
}

// How long a whole cycle is, which part of it a foot stands, and how far ahead of him it lands.
export function stride(speed: number) {
	// All out at 7.2 metres a second.
	const q = clamp(speed / 7.2)
	const long = lerp(0.95, 2.72, q ** 0.85)
	const stands = lerp(0.6, 0.25, q)
	return {ahead: (long * stands) / 2 / 1.12, long, q, stands}
}

function running(act: Act, gait: Gait) {
	const s = stride(act.speed)
	const p = gait.phase * TAU
	const mid = s.stands / 2
	const w = Math.cos(2 * TAU * (gait.phase - mid))
	const c = Math.cos(p - mid * TAU * 0.6)
	const l = footAt(gait.phase, s.ahead, s.stands, s.q)
	const r = footAt(gait.phase + 0.5, s.ahead, s.stands, s.q)
	const go = Math.exp(-gait.since / 0.13) * clamp(s.q * 1.2)
	const side = act.lean[1]
	return {
		on: [l.isOn, r.isOn],
		stance: {
			...BASE,
			Lx: 0.3,
			Ly: lerp(-0.3, -0.16, s.q) + 0.14 * Math.abs(c) * s.q - 0.08 * c * s.q,
			Lz: 0.08 - (0.14 + 0.3 * s.q) * c,
			Rx: lerp(-0.37, -0.42, s.q),
			Ry: lerp(-0.34, -0.2, s.q),
			Rz: lerp(0.03, -0.18, s.q) + (0.1 + 0.05 * s.q) * c,
			cP: 0.09 * s.q + 0.03 * w * s.q,
			cR: side * 0.4,
			cY: -0.66 * c * s.q - 0.18 * c * (1 - s.q),
			grip: s.q > 0.4 ? 1 : 0,
			hP: 0.02 + 0.24 * s.q + act.lean[0] * 0.4 + 0.4 * go,
			hR: -side * 1.7 + 0.05 * c,
			hY: 0.3 * c * s.q + 0.08 * c,
			hx: 0.018 * Math.sin(p - mid * TAU) * (1 - s.q * 0.5),
			hy: lerp(0.805, 0.775, s.q) - (0.01 + 0.03 * s.q) * w - 0.05 * go,
			kn: 0.05,
			lp: l.tip,
			lx: lerp(0.1, 0.065, s.q),
			ly: l.high,
			lz: l.z - 0.02,
			nP: -0.02 - 0.24 * s.q - 0.3 * go,
			nR: side * 0.5,
			nY: 0.34 * c * s.q - side * 1.2,
			rp: r.tip,
			rx: lerp(-0.1, -0.065, s.q),
			ry: r.high,
			rz: r.z - 0.02,
			sx: -0.4,
			sy: lerp(-0.45, 0.04, s.q) + 0.08 * Math.sin(p),
			sz: -1
		}
	} satisfies Stand
}

function flying(act: Act, gait: Gait) {
	const u = clamp(act.up / 7, -1, 1)
	const v = clamp(act.speed / 10)
	const raw = blend(blend(BASE, HIGHEST, 1), {...BASE, ...(u > 0 ? RISING : FALLING)}, smooth(0, 1, Math.abs(u)))
	// Off the other foot: left and right change places.
	const w = gait.isFlipped
		? {
				...raw,
				...Record.fromEntries(
					Array.flatMap(FEET, k => [Tuple.make(`l${k}`, raw[`r${k}`]), Tuple.make(`r${k}`, raw[`l${k}`])])
				),
				cY: -raw.cY
			}
		: raw
	const off = act.t < 0.12 ? (1 - act.t / 0.12) * Number.max(0, u) : 0
	return {
		on: [false, false],
		stance: {...w, cP: w.cP - 0.12 * off, hP: w.hP + 0.16 * v * Number.max(0, u) + 0.06 * v, hy: w.hy + 0.03 * off}
	} satisfies Stand
}

type Part = {readonly f: number; readonly to: Change}

function during(k: number, times: readonly [number, number, number, number]) {
	return smooth(times[0], times[1], k) * (1 - smooth(times[2], times[3], k))
}

// Every few seconds he does something of his own.
const HABITS: readonly ((w: Stance, k: number) => {readonly parts: readonly Part[]; readonly w: Stance})[] = [
	// What was that?
	(w, k) => ({
		parts: [
			{f: during(k, [0, 0.35, 1, 1.35]), to: {cY: 0.16, nP: -0.04, nY: 0.95}},
			{f: during(k, [1.15, 1.5, 2.2, 2.7]), to: {cY: -0.3, nP: -0.08, nY: -0.65}}
		],
		w
	}),
	// The blade on the shoulder.
	(w, k) => ({
		parts: [
			{
				f: during(k, [0, 0.45, 2.7, 3.2]),
				to: {Rx: -0.4, Ry: 0.1, Rz: 0.18, cY: -0.2, eb: 0.1, sx: -0.45, sy: 1, sz: -0.55}
			},
			{f: during(k, [0.4, 0.9, 2.6, 3.1]), to: {cR: 0.05, hR: -0.05, hx: 0.03, nR: 0.1}}
		],
		w
	}),
	// Pulls the hood down.
	(w, k) => {
		const tug = during(k, [0.5, 0.62, 0.8, 0.95])
		return {
			parts: [
				{
					f: during(k, [0, 0.4, 0.95, 1.4]),
					to: {Lx: 0.13, Ly: 0.34 - 0.05 * tug, Lz: 0.3, eb: 0.3, nP: 0.3 + 0.12 * tug, nY: 0.05}
				}
			],
			w
		}
	},
	// Taps his foot.
	(w, k) => {
		const a = during(k, [0, 0.3, 2.1, 2.5])
		return {
			parts: [{f: a, to: {Lx: 0.24, Ly: -0.2, Lz: 0.02, grip: 1, hR: -0.03, hx: 0.045, nR: -0.1, nY: 0.1}}],
			w: {...w, rp: w.rp + 0.42 * a * (0.5 + 0.5 * Math.sin(k * 11))}
		}
	}
]

function idling(act: Act, gait: Gait) {
	const b = Math.sin(act.t * 2.1)
	const z = Math.sin(act.t * 0.55)
	const n = Math.floor(act.t / HABIT)
	const k = act.t - n * HABIT - 2.4
	const calm: Stance = {
		...BASE,
		Ly: BASE.Ly + 0.012 * b,
		Ry: BASE.Ry + 0.01 * b,
		cP: BASE.cP + 0.026 * b,
		cR: BASE.cR - 0.035 * z,
		hR: BASE.hR + 0.03 * z,
		hx: BASE.hx + 0.022 * z,
		hy: BASE.hy + 0.009 * b - 0.006 * z,
		nP: BASE.nP + 0.02 * Math.sin(act.t * 2.1 - 0.9),
		nY: BASE.nY + 0.16 * Math.sin(act.t * 0.7)
	}
	const habit = HABITS[(n + gait.own) % HABITS.length]
	const done = k > 0 && Predicate.isNotUndefined(habit) ? habit(calm, k) : {parts: [], w: calm}
	const lively = Array.reduce(done.parts, done.w, (w, part) => blend(w, part.to, part.f))
	// He stops with his heels.
	return {
		on: [true, true],
		stance: gait.stopped < 0.6 ? blend(lively, HEELS, 1 - smooth(0.1, 0.55, gait.stopped)) : lively
	} satisfies Stand
}

export function pose(act: Act, gait: Gait): Stand {
	if (isActed(act.name)) return acted(act, act.name)
	if (act.name === 'run') return running(act, gait)
	if (act.name === 'air') return flying(act, gait)
	return act.name === 'brace' ? {on: [true, true], stance: {...BASE, ...ROOF}} : idling(act, gait)
}
