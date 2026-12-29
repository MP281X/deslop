import {Number} from 'effect'

import {forRange} from '#rules/math.ts'

// Each set bit starts a directed edge in the terrain index stream. Positions
// coincide across seams, but the pencil seed needs the first copy's vertex ID.
export function ridges(
	terrain: {readonly indices: Uint8Array; readonly vertices: Uint8Array},
	baked: {readonly count: number; readonly edges: Uint8Array; readonly weld: Uint8Array}
) {
	const mesh = new Int16Array(terrain.vertices.buffer, terrain.vertices.byteOffset, terrain.vertices.byteLength / 2)
	const order = new Uint16Array(terrain.indices.buffer, terrain.indices.byteOffset, terrain.indices.byteLength / 2)
	const delta = new Uint16Array(baked.weld.buffer, baked.weld.byteOffset, baked.weld.byteLength / 2)
	const strokes = new Float32Array(baked.count * 8)
	const cursor = {at: 0}
	forRange(0, order.length, k => {
		// oxlint-disable-next-line eslint/no-bitwise -- Read the little-endian bit mask from Blender.
		if (((baked.edges[k >> 3] ?? 0) & (1 << (k % 8))) === 0) return
		const i = order[k] ?? 0
		const j = order[k % 3 === 2 ? k - 2 : Number.increment(k)] ?? 0
		const a = i - (delta[i] ?? 0)
		const b = j - (delta[j] ?? 0)
		const key = Number.min(a, b) * 65_536 + Number.max(a, b)
		const seed = Math.abs(Math.sin(key * 13.19) * 1729) % 1
		const timber = (mesh[i * 10 + 6] ?? 0) < 0
		const start = cursor.at
		forRange(0, 3, axis => {
			strokes[start + axis] = (mesh[i * 10 + axis] ?? 0) / 512
			strokes[start + 4 + axis] = (mesh[j * 10 + axis] ?? 0) / 512
		})
		strokes[start + 3] = seed
		strokes[start + 7] = timber ? 1.08 : 0.87
		cursor.at += 8
	})
	return new Uint8Array(strokes.buffer)
}
