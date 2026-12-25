// Small vectors, chance and noise. Everything is told by numbers, so a moment always looks the same.
import {MutableRef, Number} from 'effect'

export type Vec3 = readonly [number, number, number]

const TAU = Math.PI * 2

export function clamp(value: number, low = 0, high = 1) {
	if (value < low) return low
	if (value > high) return high
	return value
}

export function forRange(start: number, end: number, step: number, visit: (index: number) => void) {
	const cursor = MutableRef.make(start)
	while (MutableRef.get(cursor) < end) {
		const i = MutableRef.get(cursor)
		visit(i)
		MutableRef.set(cursor, i + step)
	}
}

export function lerp(a: number, b: number, t: number) {
	return a + (b - a) * t
}

export function smooth(a: number, b: number, value: number) {
	const t = clamp((value - a) / (b - a))
	return t * t * (3 - 2 * t)
}

export function wrap(angle: number) {
	const shifted = (angle + Math.PI) % TAU
	return (shifted < 0 ? shifted + TAU : shifted) - Math.PI
}

export function damp(a: number, b: number, rate: number, dt: number) {
	return a + (b - a) * (1 - Math.exp(-rate * dt))
}

// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- Shared exported 2D magnitude helper imported across sim, camera, input, and rendering modules.
export function hyp2(x: number, y: number) {
	return Math.hypot(x, y)
}

// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- Shared exported 3D magnitude helper imported by move and vector math.
export function hyp3(x: number, y: number, z: number) {
	return Math.hypot(x, y, z)
}

export function rng(seed: number) {
	const state = MutableRef.make(Math.imul(seed, 1))
	return () => {
		const next = Math.imul(MutableRef.get(state) + 0x6d_2b_79_f5, 1)
		MutableRef.set(state, next)
		// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 PRNG requires 32-bit bitwise mixing for deterministic replay.
		const t1 = Math.imul(next ^ (next >>> 15), 1 | next)
		// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 PRNG requires 32-bit bitwise mixing for deterministic replay.
		const t2 = (t1 + Math.imul(t1 ^ (t1 >>> 7), 61 | t1)) ^ t1
		// oxlint-disable-next-line eslint/no-bitwise -- Mulberry32 PRNG outputs unsigned 32-bit integers scaled to [0, 1).
		return ((t2 ^ (t2 >>> 14)) >>> 0) / 4_294_967_296
	}
}

// Forward is (sin y, cos y), right is (-cos y, sin y): how the camera and every figure see it.
// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- Shared exported forward-X basis axis imported across sim, brain, camera, and rig modules.
export function fx(yaw: number) {
	return Math.sin(yaw)
}

// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- Shared exported forward-Z basis axis imported across sim, brain, camera, and rig modules.
export function fz(yaw: number) {
	return Math.cos(yaw)
}

export function rx(yaw: number) {
	return -Math.cos(yaw)
}

// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- Shared exported right-Z basis axis imported across sim, brain, camera, and rig modules.
export function rz(yaw: number) {
	return Math.sin(yaw)
}

export function add(a: Vec3, b: Vec3, scale = 1): Vec3 {
	return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale]
}

export function sub(a: Vec3, b: Vec3): Vec3 {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function mul(a: Vec3, scale: number): Vec3 {
	return [a[0] * scale, a[1] * scale, a[2] * scale]
}

export function dot(a: Vec3, b: Vec3) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function cross(a: Vec3, b: Vec3): Vec3 {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

// oxlint-disable-next-line @deslop/lint/no-pass-through-name -- Shared exported Vec3 magnitude helper imported across sim, hits, looks, rig, and play modules.
export function len(a: Vec3) {
	return hyp3(a[0], a[1], a[2])
}

export function unit(a: Vec3): Vec3 {
	const raw = len(a)
	const size = raw === 0 ? 1 : raw
	return [a[0] / size, a[1] / size, a[2] / size]
}

// What of `v` lies across the unit vector `along`.
export function across(v: Vec3, along: Vec3) {
	return add(v, along, -dot(v, along))
}

// The point of a triangle nearest to `p`.
export function nearest(a: Vec3, b: Vec3, c: Vec3, p: Vec3): Vec3 {
	const ab = sub(b, a)
	const ac = sub(c, a)
	const ap = sub(p, a)
	const d1 = dot(ab, ap)
	const d2 = dot(ac, ap)
	if (d1 <= 0 && d2 <= 0) return a
	const bp = sub(p, b)
	const d3 = dot(ab, bp)
	const d4 = dot(ac, bp)
	if (d3 >= 0 && d4 <= d3) return b
	const vc = d1 * d4 - d3 * d2
	if (vc <= 0 && d3 <= 0 && d1 >= 0) return add(a, ab, d1 / (d1 - d3))
	const cp = sub(p, c)
	const d5 = dot(ab, cp)
	const d6 = dot(ac, cp)
	if (d6 >= 0 && d5 <= d6) return c
	const vb = d5 * d2 - d1 * d6
	if (vb <= 0 && d6 <= 0 && d2 >= 0) return add(a, ac, d2 / (d2 - d6))
	const va = d3 * d6 - d5 * d4
	if (va <= 0 && d4 >= d3 && d5 >= d6) return add(b, sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6))
	const whole = va + vb + vc
	return add(add(a, ab, vb / whole), ac, vc / whole)
}

export function mix(a: Vec3, b: Vec3, t: number): Vec3 {
	return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

export function bend(a: Vec3, b: Vec3, l1: number, l2: number, hint: Vec3): readonly [Vec3, Vec3] {
	const rawD = sub(b, a)
	const rawSize = len(rawD)
	const reach = (l1 + l2) * 0.999
	const clamped = rawSize > reach
	const d = clamped ? mul(rawD, reach / rawSize) : rawD
	const size = clamped ? reach : rawSize
	const denom = size === 0 ? 1 : 2 * size
	const x = (l1 * l1 - l2 * l2 + size * size) / denom
	const h = Math.sqrt(Number.max(0, l1 * l1 - x * x))
	const u = unit(d)
	const q = unit(sub(hint, mul(u, dot(hint, u))))
	return [add(add(a, u, x), q, h), add(a, d)]
}
