// Settled palette, sun/dusk lighting, camera/sun projection matrices, and deterministic noise (lab/style/walk/index.js).
import {MutableRef, Number, Predicate} from 'effect'

import {f32, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Numbers in what all the shaders share about one picture.
export const FRAME = 164

export function fillLight(options: {
	readonly fog?: number
	readonly frame: Float32Array
	readonly night: number
	readonly rain: number
	readonly sun: readonly [azimuth: number, height: number]
}) {
	const heat = Math.sin(Math.PI * options.night) ** 2
	// One set of pigments. Only the incident light, bounce and air change.
	const night = Number.max(0, Number.decrement(options.night * 2))

	// Warm sunlit gouache key and cool dimensional blue-teal shadows (matching A/B).
	options.frame.set(
		[
			1.22 + 0.1 * heat - 0.62 * night - 0.24 * options.rain,
			1.13 + 0.02 * heat - 0.48 * night - 0.14 * options.rain,
			0.95 - 0.14 * heat - 0.18 * night,
			0,
			0.35 - 0.03 * heat - 0.22 * night,
			0.53 - 0.12 * heat - 0.24 * night,
			0.71 - 0.08 * heat - 0.25 * night,
			0
		],
		64
	)
	options.frame.set(
		[0.54 + 0.22 * heat - 0.46 * night, 0.78 - 0.15 * heat - 0.49 * night, 0.91 - 0.22 * heat - 0.42 * night],
		72
	)
	const [theta, height] = options.sun
	options.frame.set([Math.sin(theta) * Math.cos(height), Math.sin(height), Math.cos(theta) * Math.cos(height)], 60)
	options.frame.set([options.fog ?? 0], 75)
}

// X east, Y up, Z south: screen right is forward cross up (exact projection from lab/style/walk/index.js).
export function projectMatrix(options: {
	readonly aspect: number
	readonly eye: Vec3
	readonly fov: number
	readonly inv?: Float32Array
	readonly near?: number | undefined
	readonly out: Float32Array
	readonly pitch: number
	readonly sink?: number
	readonly span?: number
	readonly yaw: number
}) {
	const span = options.span ?? 0
	const a = Math.cos(options.yaw)
	const b = Math.sin(options.yaw)
	const c = Math.cos(options.pitch)
	const d = Math.sin(options.pitch)
	const sx = span > 0 ? 1 / span : 1 / (Math.tan(options.fov * 0.5) * options.aspect)
	const sy = span > 0 ? 1 / span : sx * options.aspect
	const r: Vec3 = span > 0 ? [a, 0, -b] : [-a, 0, b]
	const u: Vec3 = [-b * d, c, -a * d]
	const v: Vec3 = [b * c, d, a * c]
	function dot(p: Vec3) {
		return p[0] * options.eye[0] + p[1] * options.eye[1] + p[2] * options.eye[2]
	}
	const near = options.near ?? 0.1
	const mA = span > 0 ? 1 / 220 : 14_000 / (14_000 - near)
	const mB = span > 0 ? 0 : -near * mA
	forRange(0, 3, j => {
		const rj = r[j] ?? 0
		const uj = u[j] ?? 0
		const vj = v[j] ?? 0
		options.out.set([rj * sx, uj * sy, vj * mA, span > 0 ? 0 : vj], 4 * j)
		if (Predicate.isNotUndefined(options.inv)) {
			options.inv.set([rj / sx], j)
			options.inv.set([uj / sy], 4 + j)
		}
	})
	options.out.set([-dot(r) * sx, -dot(u) * sy, mB - mA * dot(v), span > 0 ? 1 : -dot(v)], 12)
	const sink = options.sink ?? 0
	if (sink !== 0) {
		forRange(0, 4, j => {
			const y = Number.increment(4 * j)
			options.out.set([f32(options.out, y) - sink * f32(options.out, 4 * j + 3)], y)
		})
	}
}

// Deterministic RGBA8 noise matching lab/light/src/work.js (0 bytes on wire).
export function makeNoiseTextureData(side: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(side * side * 4)
	const state = MutableRef.make(7)
	forRange(0, bytes.length, index => {
		const next = Math.trunc(state.current + 0x6d_2b_79_f5)
		state.current = next
		// oxlint-disable-next-line eslint/no-bitwise -- Exact Mulberry32 mix.
		const t0 = Math.imul(next ^ (next >>> 15), 1 | next)
		// oxlint-disable-next-line eslint/no-bitwise -- Exact Mulberry32 mix.
		const t1 = (t0 + Math.imul(t0 ^ (t0 >>> 7), 61 | t0)) ^ t0
		// oxlint-disable-next-line eslint/no-bitwise -- Unsigned byte output.
		bytes[index] = ((t1 ^ (t1 >>> 14)) >>> 0) % 256
	})
	return bytes
}
