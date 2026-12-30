// Settled palette, sun/dusk lighting, camera/sun projection matrices, and deterministic noise (lab/style/walk/index.js).
import {MutableRef, Number, Predicate} from 'effect'

import {f32, forRange, lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Numbers in what all the shaders share about one picture.
export const FRAME = 352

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
		76
	)
	const [theta, height] = options.sun
	const damp = lerp(0.011 + 0.077 * options.rain, 0.024 + 0.033 * options.rain, options.night)
	options.frame.set(
		[Math.sin(theta) * Math.cos(height), Math.sin(height), Math.cos(theta) * Math.cos(height), damp],
		60
	)
	options.frame.set([options.fog ?? 0], 79)
}

// Align the silhouette with the loading brush at every depth. Undo the
// displacement in the sky's inverse so the horizon moves with the street.
function centreDrawing(share: number, aspect: number, view: Float32Array, back: Float32Array, sink: number) {
	if (share === 0 && sink === 0) return
	const scale =
		((share * 2) / 2715) * (aspect >= 1 ? Math.tan((28 * Math.PI) / 180) / Math.tan((25 * Math.PI) / 180) : 1)
	const dx = (-231.5 * scale) / aspect
	const dy = 308.5 * scale - sink
	forRange(0, 4, j => {
		const w = f32(view, 4 * j + 3)
		view.set([f32(view, 4 * j) + dx * w, f32(view, Number.increment(4 * j)) + dy * w], 4 * j)
		back.set([f32(back, 12 + j) - dx * f32(back, j) - dy * f32(back, 4 + j)], 12 + j)
	})
}

// X east, Y up, Z south: screen right is forward cross up (exact projection from lab/style/walk/index.js).
export function projectMatrix(options: {
	readonly aspect: number
	readonly eye: Vec3
	readonly fov: number
	readonly gate?: number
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
		const ej = options.eye[j] ?? 0
		options.out.set([rj * sx, uj * sy, vj * mA, span > 0 ? 0 : vj], 4 * j)
		if (Predicate.isNotUndefined(options.inv)) {
			options.inv.set([rj / sx], j)
			options.inv.set([uj / sy], 4 + j)
			options.inv.set([ej / mB], 8 + j)
			options.inv.set([vj - (ej * mA) / mB], 12 + j)
		}
	})
	options.out.set([-dot(r) * sx, -dot(u) * sy, mB - mA * dot(v), span > 0 ? 1 : -dot(v)], 12)
	if (Predicate.isNotUndefined(options.inv)) {
		options.inv.set([1 / mB], 11)
		options.inv.set([-mA / mB], 15)
		centreDrawing(options.gate ?? 0, options.aspect, options.out, options.inv, options.sink ?? 0)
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
