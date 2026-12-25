// Real hits: a line swept between two steps, capsules and boxes. No pictures here.
import {Array, Number, Option, Predicate, Tuple, pipe} from 'effect'

import {add, clamp, cross, dot, len, mix, mul, sub, unit} from './math.ts'
import type {Vec3} from './math.ts'

export type OrientedBox = {
	readonly A: Vec3
	readonly N: Vec3
	readonly W: Vec3
	readonly c: Vec3
	readonly l: number
	readonly t: number
	readonly w: number
}

export type Capsule = {readonly a: Vec3; readonly b: Vec3; readonly r: number}
export type PartCapsule = Capsule & {readonly part: string}
export type BladeEdge = {readonly h: Vec3; readonly t: Vec3}
export type CutHit = {readonly at: Vec3; readonly k: number; readonly part: string}

function segSegParams(d1: Vec3, d2: Vec3, r: Vec3) {
	const A = dot(d1, d1)
	const E = dot(d2, d2)
	const f = dot(d2, r)
	if (A < 1e-9) return Tuple.make(0, E < 1e-9 ? 0 : clamp(f / E))
	const c = dot(d1, r)
	if (E < 1e-9) return Tuple.make(clamp(-c / A), 0)
	const B = dot(d1, d2)
	const D = A * E - B * B
	const s0 = D > 1e-9 ? clamp((B * f - c * E) / D) : 0
	const t0 = (B * s0 + f) / E
	if (t0 < 0) return Tuple.make(clamp(-c / A), 0)
	if (t0 > 1) return Tuple.make(clamp((B - c) / A), 1)
	return Tuple.make(s0, t0)
}

// Nearest points of two lines: [distance, point on the first, point on the second].
export function segSeg(p: Vec3, q: Vec3, a: Vec3, b: Vec3): readonly [number, Vec3, Vec3] {
	const d1 = sub(q, p)
	const d2 = sub(b, a)
	const [s, t] = segSegParams(d1, d2, sub(p, a))
	const x = add(p, d1, s)
	const y = add(a, d2, t)
	return [len(sub(x, y)), x, y]
}

export function boxPoint(box: OrientedBox, p: Vec3) {
	const d = sub(p, box.c)
	const a = Number.max(0, Math.abs(dot(d, box.W)) - box.w)
	const b = Number.max(0, Math.abs(dot(d, box.A)) - box.l)
	const c = Number.max(0, Math.abs(dot(d, box.N)) - box.t)
	return Math.hypot(a, b, c)
}

// A line and a box: the distance is convex along the line, so narrowing it down is exact.
export function segBox(p: Vec3, q: Vec3, box: OrientedBox): readonly [number, Vec3] {
	const start: readonly [number, number] = Tuple.make(0, 1)
	const bounds = Array.reduce(Array.range(0, 21), start, current => {
		const m = current[0] + (current[1] - current[0]) / 3
		const n = current[1] - (current[1] - current[0]) / 3
		return boxPoint(box, mix(p, q, m)) <= boxPoint(box, mix(p, q, n))
			? Tuple.make(current[0], n)
			: Tuple.make(m, current[1])
	})
	const x = mix(p, q, (bounds[0] + bounds[1]) / 2)
	return [boxPoint(box, x), x]
}

export function between(a: OrientedBox, b: OrientedBox, t: number): OrientedBox {
	const A = unit(mix(a.A, b.A, t))
	const rawW = mix(a.W, b.W, t)
	const W = unit(sub(rawW, mul(A, dot(rawW, A))))
	return {A, N: unit(cross(W, A)), W, c: mix(a.c, b.c, t), l: b.l, t: b.t, w: b.w}
}

// The blade went from a to b ({h: hilt, t: tip}): the first touch of every part, in order. `more`: how much it forgives.
export function cut(
	a: BladeEdge,
	b: BladeEdge,
	caps: readonly PartCapsule[],
	box: Option.Option<OrientedBox>,
	more: number
): readonly CutHit[] {
	const steps = Number.max(1, Math.ceil(Number.max(len(sub(b.t, a.t)), len(sub(b.h, a.h))) / 0.05))
	return pipe(
		Array.range(0, steps),
		Array.flatMap(i => {
			const k = i / steps
			const h = mix(a.h, b.h, k)
			const t = mix(a.t, b.t, k)
			const doorHits: readonly CutHit[] = Option.match(box, {
				onNone: () => [],
				onSome: target => {
					const [d, x] = segBox(h, t, target)
					return d <= more ? [{at: x, k, part: 'door'}] : []
				}
			})
			const bodyHits = Array.flatMap(caps, cap => {
				const [d, x, y] = segSeg(h, t, cap.a, cap.b)
				if (d > cap.r + more) return []
				return [{at: d > 1e-6 ? add(y, unit(sub(x, y)), Number.min(d, cap.r)) : x, k, part: cap.part}]
			})
			return [...doorHits, ...bodyHits]
		}),
		Array.dedupeWith((first, second) => first.part === second.part)
	)
}

// A box went from a to b: does it touch this capsule?
export function push(a: OrientedBox, b: OrientedBox, cap: Capsule, less: number): Option.Option<Vec3> {
	const top = len(sub(add(b.c, b.A, b.l), add(a.c, a.A, a.l)))
	const foot = len(sub(add(b.c, b.A, -b.l), add(a.c, a.A, -a.l)))
	const steps = Number.max(1, Math.ceil(Number.max(top, foot) / 0.06))
	return Array.findFirst(Array.range(0, steps), i => {
		const [d, x] = segBox(cap.a, cap.b, between(a, b, i / steps))
		return d <= cap.r - less ? Option.some(x) : Option.none()
	})
}

// A chain of capsules went from a to b.
export function whip(a: readonly Capsule[], b: readonly Capsule[], cap: Capsule, less: number): Option.Option<Vec3> {
	return Array.findFirst(b, (B, j) => {
		const A = a[j]
		if (Predicate.isUndefined(A)) return Option.none()
		const steps = Number.max(1, Math.ceil(Number.max(len(sub(B.a, A.a)), len(sub(B.b, A.b))) / 0.06))
		return Array.findFirst(Array.range(0, steps), i => {
			const k = i / steps
			const [d, x] = segSeg(mix(A.a, B.a, k), mix(A.b, B.b, k), cap.a, cap.b)
			return d <= cap.r + B.r - less ? Option.some(x) : Option.none()
		})
	})
}
