// The union of the authored solid, foliage and alternate LOD, before placement.
import {Number} from 'effect'

import {f32, forRange, larger, smaller} from '#rules/math.ts'
import {KIND} from '#rules/structures.ts'

export type Extent = {
	readonly bottom: number
	readonly moving: boolean
	readonly x: number
	readonly y: number
	readonly z: number
}

export function extent(...parts: readonly Uint8Array[]) {
	const box = {bottom: 0, moving: false, x: 0, y: 0, z: 0}
	for (const bytes of parts) {
		const vertices = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		forRange(0, bytes.length / 20, i => {
			const j = i * 20
			const y = vertices.getInt16(j + 2, true) / 1024
			box.x = larger(box.x, Math.abs(vertices.getInt16(j, true)) / 1024)
			box.z = larger(box.z, Math.abs(vertices.getInt16(j + 4, true)) / 1024)
			box.y = larger(box.y, y)
			box.bottom = smaller(box.bottom, y)
			if (vertices.getInt8(j + 11) > 0) box.moving = true
		})
	}
	return box
}

export const STAMP = 20

// Keep the full horizon contraction inside the box. propTransform also fits
// trunks at the root, leans and bends branches, and lifts cloth in a gust.
export function boundStamps(words: Float32Array, box: Extent) {
	const out = new Float32Array((words.length / 12) * STAMP)
	forRange(0, words.length / 12, i => {
		const j = i * 12
		const base = i * STAMP
		out.set(words.subarray(j, j + 12), base)
		const kind = f32(words, j + 3)
		const tree = Number.between(kind, {maximum: KIND.birch, minimum: KIND.oak})
		const height = f32(words, j + 5)
		const hoop = kind === KIND.ring ? f32(words, j + 11) : 0
		const bottom = box.bottom * height
		const top = box.y * height + hoop
		const c = Math.abs(f32(words, j + 8))
		const s = Math.abs(f32(words, j + 9))
		const root = kind === KIND.oak ? 1.48 : 1
		const fit = tree ? 1.18 * root : 1
		const x = box.x * f32(words, j + 4) * fit
		const z = box.z * f32(words, j + 6) * fit
		const gust = box.moving ? 0.56 : 0
		const cloth = gust + (kind === KIND.vigil ? 0.2 : 0)
		const reach = tree ? height * (0.05 * box.y + 0.056) : cloth
		const margin = 0.005 + 0.000002 * (Math.abs(f32(words, j)) + Math.abs(f32(words, j + 2)))
		const spread = margin + (kind === KIND.ring ? 2 : reach)
		out.set(
			[
				f32(words, j),
				f32(words, Number.increment(j)) + (top + bottom) / 2,
				f32(words, j + 2),
				0,
				c * x + s * z + spread,
				(top - bottom) / 2 + margin + gust + (kind === KIND.vigil ? 0.08 : 0),
				s * x + c * z + spread,
				0
			],
			base + 12
		)
	})
	return out
}
