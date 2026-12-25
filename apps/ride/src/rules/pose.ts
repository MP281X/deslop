// Where every bone, blade and door is. The rules read it to decide what touches what, the picture reads it to draw: so the two can never disagree.
import {Array, Function, Number, Option, Predicate, Struct, Tuple} from 'effect'

import type {BladeEdge, Capsule, OrientedBox, PartCapsule} from './hits.ts'
import {
	add,
	bend,
	clamp,
	cross,
	damp,
	dot,
	fx,
	fz,
	hyp2,
	lerp,
	mix,
	mul,
	rx,
	rz,
	smooth,
	sub,
	unit,
	wrap
} from './math.ts'
import type {Vec3} from './math.ts'

import type {BossTrick} from '#bosses/boss.ts'
import type {MoveKind} from '#room/shared.ts'

// How a cut goes: round you from one side to the other, or up and over. side and up in radians, before the cut and after it.
const SWEEPS: Readonly<
	Record<MoveKind, {readonly side: readonly [number, number]; readonly up: readonly [number, number]}>
> = {
	air: {side: [1.2, -1.2], up: [-0.15, -0.3]},
	air2: {side: [-1.2, 1.2], up: [-0.15, -0.3]},
	air3: {side: [0, 0], up: [1.9, -0.7]},
	dull: {side: [0.5, -0.2], up: [-0.2, -0.5]},
	l1: {side: [1.15, -1.15], up: [-0.1, -0.3]},
	l2: {side: [-1.15, 1.15], up: [-0.3, -0.1]},
	l3: {side: [0.15, -0.1], up: [2, -0.45]},
	plunge: {side: [0, 0], up: [-0.6, -1.3]},
	rise: {side: [0, 0], up: [-0.8, 1.6]}
}

export const HL = 1.85
export const HW = 0.92
export const HT = 0.15
export const LIT = 0.42

export type BossPose = {
	readonly L: Vec3
	readonly W: Vec3
	readonly a: Vec3
	readonly arm: number
	readonly b: Vec3
	readonly c: Vec3
	readonly hp: number
	readonly hr: number
	readonly hx: number
	readonly hy: number
	readonly le: number
	readonly on: number
	readonly tw: number
	readonly x: Vec3
	readonly y: Option.Option<Vec3>
}

export type BossBones = {
	readonly arms: readonly [readonly [Vec3, Vec3, Vec3], readonly [Vec3, Vec3, Vec3]]
	readonly chest: Vec3
	readonly door: OrientedBox
	readonly eye: Vec3
	readonly f: Vec3
	readonly face: Vec3
	readonly hc: Vec3
	readonly hd: Vec3
	readonly heart: Vec3
	readonly hip: Vec3
	readonly legs: readonly [readonly [Vec3, Vec3, Vec3], readonly [Vec3, Vec3, Vec3]]
	readonly long: Option.Option<readonly Vec3[]>
	readonly look: Vec3
	readonly neck: Vec3
	readonly o: Vec3
	readonly q: BossPose
	readonly r: Vec3
	readonly sr: Vec3
	readonly two: boolean
	readonly u: Vec3
	readonly up: Vec3
}

// Somebody with a blade, as far as the blade goes by them.
export type Bladed = {
	readonly k: Option.Option<MoveKind>
	readonly long: number
	readonly m: Option.Option<{readonly on: readonly [number, number]}>
	readonly t: number
	readonly tilt: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

export type PosedBoss = {
	readonly alive: boolean
	readonly b: Option.Option<{readonly dur: number; readonly tell: number}>
	readonly back: number
	readonly base: number
	readonly face: number
	readonly fl: number
	readonly flPart: string
	readonly flinch: number
	readonly how: string
	readonly i: number
	readonly k: Option.Option<string>
	leaf: number
	mix: number
	pose: Option.Option<BossPose>
	poseKey: string
	prev: Option.Option<BossPose>
	readonly s: string
	readonly t: number
	readonly trick: Option.Option<BossTrick>
	readonly vx: number
	readonly vz: number
	readonly walk: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

function easeOut(k: number) {
	return 1 - (1 - k) ** 3
}

function blendBoss(p: BossPose, q: BossPose, k: number) {
	const py = Option.orElse(p.y, () => q.y)
	const qy = Option.orElse(q.y, () => p.y)
	const y = Option.flatMap(py, fromY => Option.map(qy, toY => mix(fromY, toY, k)))
	return {
		L: mix(p.L, q.L, k),
		W: mix(p.W, q.W, k),
		a: mix(p.a, q.a, k),
		arm: lerp(p.arm, q.arm, k),
		b: mix(p.b, q.b, k),
		c: mix(p.c, q.c, k),
		hp: lerp(p.hp, q.hp, k),
		hr: lerp(p.hr, q.hr, k),
		hx: lerp(p.hx, q.hx, k),
		hy: lerp(p.hy, q.hy, k),
		le: lerp(p.le, q.le, k),
		on: lerp(p.on, q.on, k),
		tw: lerp(p.tw, q.tw, k),
		x: mix(p.x, q.x, k),
		y
	} satisfies BossPose
}

// From a body's own ahead, up and right to the world's.
function turned(ahead: Vec3, right: Vec3) {
	return (v: Vec3) => add(add(mul(ahead, v[0]), [0, 1, 0], v[1]), right, v[2])
}

// Where the edge is by the rules. The picture shows the same cut in its own time, at the same moment and place.
export function blade(p: Bladed): BladeEdge {
	const sweep = SWEEPS[Option.getOrElse(p.k, Function.constant('l1' as const))]
	const on = Option.match(p.m, {onNone: Function.constant([0, 1] as const), onSome: Struct.get('on')})
	const k = easeOut(clamp((p.t - on[0]) / Number.min(0.12, on[1] - on[0])))
	const side = lerp(sweep.side[0], sweep.side[1], k)
	const up = lerp(sweep.up[0], sweep.up[1], k) + p.tilt
	const d = turned(
		[fx(p.yaw), 0, fz(p.yaw)],
		[rx(p.yaw), 0, rz(p.yaw)]
	)([Math.cos(up) * Math.cos(side), Math.sin(up), Math.cos(up) * Math.sin(side)])
	const hand: Vec3 = [p.x, p.y + 1.05, p.z]
	return {h: add(hand, d, 0.3), t: add(hand, d, 0.55 + p.long)}
}

export function capsule(p: {readonly s: string; readonly x: number; readonly y: number; readonly z: number}): Capsule {
	return p.s === 'dodge'
		? {a: [p.x, p.y + 0.3, p.z], b: [p.x, p.y + 0.8, p.z], r: 0.3}
		: {a: [p.x, p.y + 0.3, p.z], b: [p.x, p.y + 1.3, p.z], r: 0.3}
}

// The shield as it is drawn: before the left hand, or overhead for a friend to jump from.
export function shieldBox(p: {
	readonly s: string
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}): OrientedBox {
	const f: Vec3 = [fx(p.yaw), 0, fz(p.yaw)]
	const isTop = p.s === 'brace'
	const N: Vec3 = isTop ? [0, 1, 0] : unit(add(f, [rx(p.yaw), 0, rz(p.yaw)], -0.5))
	const A: Vec3 = isTop ? f : [0, 1, 0]
	return {
		A,
		N,
		W: unit(cross(A, N)),
		c: isTop ? [p.x, p.y + 1.78, p.z] : add([p.x, p.y + 0.95, p.z], N, 0.42),
		l: 0.46,
		t: 0.04,
		w: 0.4
	}
}

// ---- the Doorman poses
const D0: BossPose = {
	L: [0.06, 1, 0.06],
	W: [0.95, 0, -0.35],
	a: [0.35, 0, -0.42],
	arm: 0,
	b: [-0.35, 0, 0.42],
	c: [0.75, 1.95, 1.35],
	hp: 0,
	hr: 0,
	hx: 0,
	hy: 2.05,
	le: 0.12,
	on: 0,
	tw: 0,
	x: [0.9, 1.7, -1.1],
	y: Option.none()
}

function Q(o: Partial<BossPose>) {
	return {...D0, ...o} satisfies BossPose
}

const SLAMU = Q({
	L: [-0.42, 0.9, 0],
	W: [0, 0, 1],
	a: [0.75, 0.25, -0.4],
	b: [-0.7, 0, 0.42],
	c: [-0.95, 5.5, 0],
	hp: 0.25,
	hx: -0.35,
	hy: 2.15,
	le: -0.38,
	on: 1
})
const SLAMM = Q({
	L: [0.75, 0.7, 0],
	W: [0, 0, 1],
	a: [0.9, 0, -0.4],
	b: [-0.7, 0, 0.42],
	c: [1.5, 5, 0],
	hx: 0.1,
	hy: 2,
	le: 0.15,
	on: 1
})
const SLAMD = Q({
	L: [1, -0.02, 0],
	W: [0, 0, 1],
	a: [1.25, 0, -0.5],
	b: [-0.9, 0, 0.5],
	c: [3.35, 0.24, 0],
	hp: -0.3,
	hx: 0.75,
	hy: 1.35,
	le: 0.95,
	on: 1
})
const TUG = Q({...SLAMD, hr: 0.2, hx: 0.55, hy: 1.55, le: 0.7})
const LATEU = Q({
	L: [-0.92, 0.32, 0],
	W: [0.32, 0.92, 0],
	a: [0.2, 0, -0.3],
	b: [-0.25, 0, 0.3],
	c: [-0.7, 5.35, 0.1],
	hr: 0.75,
	hx: -0.2,
	hy: 2.3,
	le: -0.12,
	on: 1,
	tw: 0.5
})
const LATED = Q({...SLAMD, L: [1, -0.03, 0], W: [0.03, 1, 0], c: [3.5, 0.95, 0], hp: 0})
const SWEEPU = Q({
	L: [-0.42, 0.02, 0.9],
	W: [0.9, 0.1, 0.42],
	a: [0.9, 0, -0.65],
	b: [-0.75, 0, 0.7],
	c: [-1, 0.95, 2.3],
	hr: -0.25,
	hx: -0.2,
	hy: 1.45,
	le: 0.35,
	on: 1,
	tw: 1.1
})
function sweepAt(k: number, R = 2.75) {
	const a = lerp(2.2, -2.2, k)
	const c = Math.cos(a)
	const s = Math.sin(a)
	return Q({
		L: [c, 0, s],
		W: [-s, 0.06, c],
		a: [0.85, 0, -0.7],
		b: [-0.75, 0, 0.7],
		c: [c * R, 0.55, s * R],
		hx: 0.05,
		hy: 1.35,
		le: 0.45,
		on: 1,
		tw: a * 0.55
	})
}
const SHOVEU = Q({
	L: [0.08, 1, 0],
	W: [0, 0, 1],
	a: [0.62, 1.35, -0.25],
	b: [-0.45, 0, 0.35],
	c: [1, 2, 0],
	hp: 0.1,
	hx: -0.35,
	hy: 2.1,
	le: -0.3,
	on: 0.5
})
const SHOVED = Q({
	L: [0.25, 1, 0],
	W: [0, 0, 1],
	a: [3, 1.35, -0.2],
	b: [-0.6, 0, 0.35],
	c: [4.2, 1.85, 0],
	hx: 0.8,
	hy: 1.75,
	le: 0.15,
	on: 0,
	x: [1, 2.6, -1.3]
})
const SLIDEU = Q({
	L: [-0.42, 0.9, 0],
	W: [0, 0, 1],
	a: [0.1, 0, -0.45],
	b: [-1.7, 0, 0.45],
	c: [1.05, 1.55, 0],
	hx: -0.7,
	hy: 1.1,
	le: 0.75,
	on: 1
})
const SLIDEG = Q({
	...SLIDEU,
	L: [-0.72, 0.7, 0],
	a: [-0.9, 0.05, -0.45],
	b: [-1.9, 0.1, 0.45],
	c: [1.15, 1.2, 0],
	hx: -0.5,
	hy: 0.95
})
const REEL = Q({
	L: [-0.7, 0.7, 0.3],
	W: [0.5, 0.3, 0.8],
	a: [0.9, 0.1, -0.5],
	b: [-0.8, 0, 0.6],
	c: [-1.2, 1.3, 1.9],
	hr: -0.6,
	hx: -0.5,
	hy: 1.75,
	le: -0.55,
	tw: -0.5,
	x: [0.6, 3.6, -1.6]
})
const KNEEL = Q({
	L: [0.95, 0, 0.3],
	W: [-0.3, 0, 0.95],
	a: [0.75, 0, -0.45],
	b: [-0.55, 0, 0.45],
	c: [1.2, 0.2, 2.2],
	hp: -0.35,
	hr: 0.35,
	hx: 0,
	hy: 0.85,
	le: 0.85,
	x: [1.5, 0.15, -0.85]
})
const DEAD = Q({...KNEEL, hr: 0.1, hx: 0.5, hy: 0.35, le: 1.45, x: [2.4, 0.1, -0.9]})

const T0 = Q({
	L: Tuple.make(0, 1, 0),
	W: Tuple.make(0, 0, 1),
	a: [-0.45, 0, -0.4],
	arm: 1,
	b: [-1.15, 0, 0.4],
	c: Tuple.make(0.95, 1.98, 0),
	hp: -0.5,
	hr: 0.5,
	hx: -0.75,
	hy: 1.75,
	le: 0.55,
	on: 1,
	x: [2.3, 0.8, 1.5],
	y: Option.some(Tuple.make(2, 3, 1.2))
})

function T(o: Partial<BossPose>) {
	return {...T0, ...o} satisfies BossPose
}

const JABU = T({
	L: [-0.08, 1, -0.08],
	c: [0.75, 1.98, 0],
	x: [-1.3, 2.7, 1.9],
	y: Option.some(Tuple.make(1.9, 2.3, 3.6))
})
const JABD = T({L: [0.1, 1, 0], c: [1.05, 1.98, 0], x: [8.7, 0.55, 0], y: Option.some(Tuple.make(4.8, 2.9, 0.1))})
const ARMU = T({L: [0, 1, 0.1], x: [-4.6, 0.4, 3], y: Option.some(Tuple.make(0.6, 2.9, 3.6))})
function armAt(k: number) {
	const a = lerp(3.1, -3.1, k)
	const c = Math.cos(a)
	const s = Math.sin(a)
	return T({x: [0.6 + c * 6.6, 0.4, s * 6.8], y: Option.some(Tuple.make(1.3 + c * 3, 1.7, s * 3.2))})
}
const HOOKU = T({
	L: [-0.26, 1, 0],
	a: [-0.9, 0, -0.4],
	b: [-1.6, 0, 0.4],
	hr: -0.8,
	hx: -1.3,
	x: [-1.6, 6.3, -0.4],
	y: Option.some(Tuple.make(1.4, 5.9, 0.6))
})
const HOOKD = T({L: [0.12, 1, 0], x: [7.2, 0.4, 0], y: Option.some(Tuple.make(4.2, 4.6, 0))})
const CRUSHU = T({
	L: [-0.55, 0.85, 0],
	a: [-1.3, 0, -0.4],
	b: [-2, 0, 0.4],
	c: [0.1, 2.35, 0],
	hx: -1.75,
	hy: 1.6,
	x: [1.2, 5, 1.6],
	y: Option.some(Tuple.make(1.6, 3.6, 1.2))
})
const CRUSHD = T({
	L: [1, 0, 0],
	c: [3.1, 0.3, 0],
	hx: 0.9,
	hy: 1.2,
	le: 1,
	x: [4.2, 0.4, 2.2],
	y: Option.some(Tuple.make(3, 1.6, 1.6))
})
const T_REEL = T({
	L: [-0.32, 0.95, 0.15],
	a: [-1.1, 0, -0.5],
	b: [-2, 0, 0.5],
	c: [0.1, 1.9, 0.1],
	hx: -1.6,
	hy: 1.4,
	x: [1.6, 3.4, 2.6],
	y: Option.some(Tuple.make(1.3, 4, 1.6))
})
const T_KNEEL = T({
	L: [0.72, 0.7, 0],
	a: [-1, 0, -0.45],
	b: [-2.1, 0, 0.45],
	c: [0.9, 1.35, 0],
	hx: -1.7,
	hy: 0.8,
	le: 1,
	x: [3.6, 0.15, 1.2],
	y: Option.some(Tuple.make(2.3, 0.7, 1.1))
})

const UPS: Readonly<Record<string, readonly BossPose[]>> = {
	arm: [ARMU],
	crush: [CRUSHU, CRUSHU, CRUSHD, CRUSHD],
	drop: [SLAMU, SLAMM, SLAMD, TUG],
	hook: [HOOKU, HOOKU, HOOKD, HOOKD],
	jab: [JABU, JABU, JABD, JABD],
	late: [LATEU, SLAMM, LATED, LATED],
	shove: [SHOVEU, SHOVEU, SHOVED, SHOVED],
	slam: [SLAMU, SLAMM, SLAMD, TUG],
	slide: [SLIDEU],
	sweep: [SWEEPU]
}

const SHUT = Q({
	L: [0.05, 1, 0],
	W: [0.12, 0, 1],
	a: [0.4, 0, -0.42],
	b: [-0.45, 0, 0.42],
	c: [0.98, 1.95, 0.12],
	hy: 1.95,
	on: 1,
	x: [0.8, 2.3, -0.8]
})
const RAMP = Q({...SLAMD, L: [0.86, -0.5, 0], c: [3.05, 1.2, 0], hp: -0.2, hr: 0.15, hx: 0.5, hy: 1.62, le: 0.68})
const T_RAMP = T({...CRUSHD, L: [0.86, -0.5, 0], c: [3.05, 1.2, 0], hx: 0.4, hy: 1.5, le: 0.7})
const STAG = Q({...KNEEL, hr: 0.4, hy: 1.05, le: 0.72, x: [1.1, 0.7, -1.2]})
const SPIN = Q({...REEL, L: [-0.8, 0.3, -0.5], W: [0.3, 0.9, 0.1], c: [-1.7, 1, -1.6], hr: 0.6, tw: 1.2})

function wishBossWindup(
	b: PosedBoss,
	blow: {readonly dur: number; readonly tell: number},
	k: string,
	u: readonly BossPose[],
	left: number
) {
	const u0 = u[0] ?? SLAMU
	const kk = easeOut(clamp(b.t / Number.min(0.42, blow.tell * 0.5)))
	const base = blendBoss(
		Option.getOrElse(b.prev, () => SHUT),
		u0,
		kk
	)
	const tricked = Option.match(b.trick, {
		onNone: () => base,
		onSome: trick => {
			const v = kk * (left > 0.12 ? 1 : left / 0.12)
			const hitch = trick.kind === 'late' ? smooth(0.62, 0.72, b.t) * (1 - smooth(0.8, 0.95, b.t)) : 0
			return {
				...base,
				L: Tuple.make(base.L[0] + hitch * 0.6, base.L[1], base.L[2] + trick.side * 0.4 * v),
				hr: base.hr + trick.side * 1.1 * v,
				hx: base.hx + hitch * 0.5,
				tw: base.tw + trick.side * 0.25 * v
			} satisfies BossPose
		}
	})
	const sh = left < LIT ? smooth(LIT, 0, left) : 0
	const liftScale = k === 'late' || k === 'hook' ? 1 : 0.4
	const armX = tricked.arm > 0 ? Tuple.make(tricked.x[0] - 0.7 * sh, tricked.x[1] + 0.3 * sh, tricked.x[2]) : tricked.x
	const shaken =
		sh > 0
			? {
					...tricked,
					c: Tuple.make(tricked.c[0] - 0.22 * sh, tricked.c[1] + 0.1 * sh * liftScale, tricked.c[2]),
					hx: tricked.hx - 0.14 * sh,
					x: armX
				}
			: tricked
	const u1 = u[1]
	if (left < 0.09 && Predicate.isNotUndefined(u1) && u1 !== u0) return blendBoss(shaken, u1, 1 - left / 0.09)
	return shaken
}

function slideAt(blow: {readonly dur: number}, left: number) {
	return -left < blow.dur ? SLIDEG : blendBoss(SLIDEG, SLIDEU, clamp((-left - blow.dur) / 0.2))
}

function wishBossBlow(b: PosedBoss, blow: {readonly dur: number; readonly tell: number}) {
	const k = Option.getOrElse(b.k, Function.constant('slam'))
	const u = (k === 'drop' && b.face === 2 ? UPS['crush'] : UPS[k]) ?? UPS['slam'] ?? [SLAMU]
	const u0 = u[0] ?? SLAMU
	const left = blow.tell - b.t
	if (left > 0) return wishBossWindup(b, blow, k, u, left)
	const e = clamp(-left / blow.dur)
	if (k === 'sweep') return e < 1 ? sweepAt(e) : sweepAt(1 + Number.min(0.05, (-left - blow.dur) * 0.1))
	if (k === 'arm') return armAt(e)
	if (k === 'slide') return slideAt(blow, left)
	return blendBoss(u[1] ?? u0, u[2] ?? u0, easeOut(clamp(-left / (k === 'shove' ? 0.13 : 0.06))))
}

function spentBasePose(b: PosedBoss, rest: BossPose) {
	if (b.how === 'thrown') return b.face === 2 ? T_REEL : REEL
	const l = Option.getOrElse(b.k, Function.constant(''))
	if (l === 'sweep') return sweepAt(1)
	if (l === 'arm') return armAt(1)
	if (l === 'slide') return SLIDEU
	return UPS[l]?.[3] ?? rest
}

function wishBossKnee(b: PosedBoss) {
	const isFin = b.how === 'fin'
	const q = blendBoss(b.face === 2 ? T_REEL : REEL, b.face === 2 ? T_KNEEL : KNEEL, isFin ? 1 : smooth(0, 0.22, b.t))
	return isFin ? {...q, hr: q.hr - 0.5, le: q.le + 0.3 * smooth(0, 0.12, b.t) * (1 - smooth(0.4, 0.8, b.t))} : q
}

function wishBossReel(b: PosedBoss) {
	const two = b.face === 2
	if (b.how === 'knee' || b.how === 'fin') return wishBossKnee(b)
	const tug = Math.sin(b.t * 13) * 0.035
	if (b.how === 'hand') {
		const k = UPS[Option.getOrElse(b.k, Function.constant('jab'))]?.[2] ?? JABD
		return {...k, hx: k.hx - Math.abs(tug) * 1.4}
	}
	if (b.how === 'ramp') {
		const q = two ? T_RAMP : RAMP
		return {...q, hx: q.hx - Math.abs(tug), le: q.le + tug}
	}
	const faceOneReel = b.how === 'spin' ? SPIN : REEL
	const q0 = two ? T_REEL : faceOneReel
	const q1 = two ? T_KNEEL : STAG
	const sway = Math.sin(b.t * 5) * 0.06
	const q = blendBoss(q0, q1, smooth(0.28, 0.6, b.t))
	return {...q, le: q.le + sway}
}

function wishBoss(b: PosedBoss, t: number) {
	const rest = b.face === 2 ? T0 : SHUT
	if (b.s === 'blow') {
		const blowPose = Option.map(b.b, blow => wishBossBlow(b, blow))
		if (Option.isSome(blowPose)) return Option.getOrElse(blowPose, () => rest)
	}
	if (b.s === 'stuck') {
		const base = UPS[Option.getOrElse(b.k, Function.constant(''))]?.[2] ?? rest
		const w = Math.sin(b.t * 14) * 0.05
		return {...base, hx: base.hx - Math.abs(w)}
	}
	if (b.s === 'spent') {
		return blendBoss(spentBasePose(b, rest), rest, smooth(b.back * 0.35, b.back, b.t))
	}
	if (b.s === 'reel') return wishBossReel(b)
	if (b.s === 'dead') return blendBoss(KNEEL, DEAD, smooth(0.5, 1.4, b.t))
	if (b.s === 'turn') {
		return b.t < 0.8
			? blendBoss(KNEEL, SLAMU, smooth(0.3, 0.75, b.t))
			: blendBoss({...T0, hx: -1}, T0, smooth(0.8, 1.35, b.t))
	}
	const w = b.walk * 1.35
	const k = clamp(hyp2(b.vx, b.vz) / 2)
	const c = Math.cos(w)
	const s = Math.sin(w)
	const calm = Math.sin(t * 1.6) * 0.03
	return {
		...rest,
		a: [lerp(rest.a[0], c * 0.75, k), Number.max(0, -s) * 0.25 * k, rest.a[2]],
		b: [lerp(rest.b[0], -c * 0.75, k), Number.max(0, s) * 0.25 * k, rest.b[2]],
		hy: rest.hy + calm + Math.abs(s) * 0.05 * k,
		tw: c * 0.12 * k
	} satisfies BossPose
}

function bossBlendRate(b: PosedBoss) {
	if (b.s === 'spent') return 0.05
	if (b.s === 'idle') return 0.35
	return b.how === 'ramp' ? 0.2 : 0.12
}

export function poseBoss(b: PosedBoss, dt: number, time: number): BossPose {
	const blowKey = b.s === 'blow' ? `${Option.getOrElse(b.k, Function.constant(''))}${b.i}` : ''
	const key = `${b.s}${blowKey}${b.face}${b.s === 'reel' && b.y > 0.08 ? 'a' : 'g'}`
	if (Option.isNone(b.prev)) {
		// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss initial blend pose is set in place.
		b.prev = Option.some(SHUT)
	}
	if (key !== b.poseKey) {
		// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss blend snapshot updates in place on state change.
		b.prev = Option.isSome(b.pose) ? b.pose : Option.some(SHUT)
		// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss blend progress resets in place on state change.
		b.mix = 0
		// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss pose key tracks transitions in place.
		b.poseKey = key
	}
	const inWindup = b.s === 'blow' && Option.exists(b.b, blow => blow.tell - b.t > 0)
	// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss blend progress advances in place each tick.
	b.mix = inWindup ? 1 : Number.min(1, b.mix + dt / bossBlendRate(b))
	const raw = wishBoss(b, time)
	const q =
		b.mix < 1 && b.s !== 'blow'
			? blendBoss(
					Option.getOrElse(b.prev, () => SHUT),
					raw,
					b.mix * b.mix * (3 - 2 * b.mix)
				)
			: raw
	// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss phase-two blend advances in place each tick.
	b.leaf = damp(b.leaf, b.face === 2 ? 1 : 0, 6, dt)
	// oxlint-disable-next-line eslint/no-param-reassign -- PosedBoss cached pose updates in place each tick.
	b.pose = Option.some(q)
	return q
}

function applyBossFlinch(base: BossPose, b: PosedBoss, along: number, side: number) {
	if (b.flinch <= 0.01) return base
	return {
		...base,
		hp: base.hp - (b.flPart === 'head' ? along * b.flinch * 0.6 : 0),
		hr: base.hr + (b.flPart === 'head' ? side * b.flinch * 0.9 : side * b.flinch * 0.25),
		hy: base.hy - (b.flPart === 'leg' ? b.flinch * 0.28 : 0),
		le: base.le + along * b.flinch * (b.flPart === 'body' ? 0.4 : 0.15),
		tw: base.tw + (b.flPart === 'arm' ? side * b.flinch * 0.7 : 0)
	} satisfies BossPose
}

export function bonesBoss(b: PosedBoss): BossBones {
	const f: Vec3 = [fx(b.yaw), 0, fz(b.yaw)]
	const r: Vec3 = [rx(b.yaw), 0, rz(b.yaw)]
	const u: Vec3 = [0, 1, 0]
	const along = Math.cos(wrap(b.fl - b.yaw))
	const side = fx(b.fl) * r[0] + fz(b.fl) * r[2]
	const q = applyBossFlinch(
		Option.getOrElse(b.pose, () => SHUT),
		b,
		along,
		side
	)
	const shift = b.flPart === 'door' ? 0.1 : 0.2
	const o: Vec3 = [b.x + fx(b.fl) * b.flinch * shift, b.base + b.y, b.z + fz(b.fl) * b.flinch * shift]
	const D = turned(f, r)
	function L(v: Vec3) {
		return add(o, D(v))
	}
	const two = b.face === 2
	const hip = L([q.hx, q.hy, 0])
	const up = unit(D([Math.sin(q.le), Math.cos(q.le), 0]))
	const sr = unit(D([-Math.sin(q.tw), 0, Math.cos(q.tw)]))
	const chest = add(hip, up, 0.95)
	const neck = add(hip, up, 1.38)
	const hd = unit(add(add(mul(up, 1), f, 0.15), r, q.hr))
	const hc = add(neck, hd, 0.34)
	function makeLeg(sideOffset: number, foot: Vec3, kneeHint: number) {
		const h = add(hip, r, sideOffset)
		const [kn, a] = bend(h, L([foot[0], foot[1] + 0.17, foot[2]]), 1.08, 1.06, add(f, r, kneeHint))
		return Tuple.make(h, kn, a)
	}
	const A = unit(D(q.L))
	const c = L(q.c)
	const rawW = D(q.W)
	const W = unit(sub(rawW, mul(A, dot(rawW, A))))
	const N = unit(cross(W, A))
	const face = dot(N, f) > 0 || Math.abs(dot(N, f)) < 0.2 ? N : mul(N, -1)
	const eye = add(add(add(c, face, 0.16), A, 0.75), W, -0.12)
	function makeArm(s: number) {
		const sh = add(add(neck, sr, s * 0.42), up, -0.16)
		const sd = dot(W, r) * s >= 0 ? 1 : -1
		const wide = Math.abs(dot(W, r))
		const doorNormalOffset = dot(N, f) > 0 ? -0.1 : 0.1
		const widthScale = wide > 0.35 ? 1 : 0.2
		const baseHand = two
			? add(add(add(c, A, HL * 0.55), W, sd * HW), N, doorNormalOffset)
			: add(add(c, A, -HL * 0.5), W, sd * (HW + 0.02) * widthScale)
		const h = !two && s < 0 ? mix(L(q.x), baseHand, q.on) : baseHand
		const [e, hh] = bend(sh, h, 1.2, 1.25, add(add(mul(r, s * 0.9), u, -0.5), f, -0.3))
		return Tuple.make(sh, e, hh)
	}
	const long: Option.Option<readonly Vec3[]> =
		q.arm > 0 && b.leaf > 0.05
			? Option.map(q.y, yLocal => {
					const s0 = add(add(c, face, 0.05), W, 0.2)
					const h = L(q.x)
					const y = L(yLocal)
					return Array.makeBy(9, i => {
						const t = i / 8
						return mix(mix(s0, y, t), mix(y, h, t), t)
					})
				})
			: Option.none()
	return {
		arms: [makeArm(-1), makeArm(1)],
		chest,
		door: {A, N, W, c, l: HL, t: HT, w: HW},
		eye,
		f,
		face,
		hc,
		hd,
		heart: chest,
		hip,
		legs: [makeLeg(-0.2, q.a, -0.15), makeLeg(0.2, q.b, 0.15)],
		long,
		look: unit(add(add(f, u, q.hp - 0.12), r, 0)),
		neck,
		o,
		q,
		r,
		sr,
		two,
		u,
		up
	}
}

// What a blade can touch.
export function shapes(B: BossBones): readonly PartCapsule[] {
	const headEye: readonly PartCapsule[] = B.two
		? [{a: add(B.eye, B.door.A, -0.2), b: add(B.eye, B.door.A, 0.2), part: 'head', r: 0.38}]
		: []
	const legs = Array.flatMap(B.legs, leg => [
		{a: leg[0], b: leg[1], part: 'leg', r: 0.18} satisfies PartCapsule,
		{a: leg[1], b: leg[2], part: 'leg', r: 0.17} satisfies PartCapsule
	])
	const arms = Array.flatMap(B.arms, arm => [
		{a: arm[0], b: arm[1], part: 'arm', r: 0.17} satisfies PartCapsule,
		{a: arm[1], b: arm[2], part: 'arm', r: 0.14} satisfies PartCapsule
	])
	const longCaps = Option.match(B.long, {
		onNone: () => Array.empty<PartCapsule>(),
		onSome: pts =>
			Array.flatMap([0, 2, 4, 6] as const, i => {
				const a = pts[i]
				const b = pts[i + 2]
				const radius = 0.17 + (i === 6 ? 0.1 : 0)
				return Predicate.isNotUndefined(a) && Predicate.isNotUndefined(b)
					? [{a, b, part: 'arm', r: radius} satisfies PartCapsule]
					: []
			})
	})
	return [
		...headEye,
		{a: B.neck, b: B.hc, part: 'head', r: 0.24},
		{a: B.hip, b: B.neck, part: 'body', r: 0.36},
		...legs,
		...arms,
		...longCaps
	]
}

export function reachArm(B: BossBones): readonly Capsule[] {
	return Option.match(B.long, {
		onNone: () => Array.empty<Capsule>(),
		onSome: pts =>
			Array.flatMap([2, 4, 6] as const, i => {
				const a = pts[i]
				const b = pts[i + 2]
				const radius = i === 6 ? 0.36 : 0.18
				return Predicate.isNotUndefined(a) && Predicate.isNotUndefined(b) ? [{a, b, r: radius} satisfies Capsule] : []
			})
	})
}

export function partAt(B: BossBones, part: string): Vec3 {
	if (part === 'head') return B.two ? B.eye : B.hc
	if (part === 'body') return B.chest
	if (part === 'leg') return B.legs[1][1]
	if (part === 'door') return B.door.c
	return B.arms[0][1]
}
