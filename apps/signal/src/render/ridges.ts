import {MutableHashMap, Number, Option, Predicate, Tuple, pipe} from 'effect'

import {forRange} from '#rules/math.ts'

// Recover the topology once on upload. The mesh splits points at UV seams
// and bedding planes: neither a seam nor a triangulation diagonal is a crease.
export function ridges(terrain: {readonly indices: Uint8Array; readonly vertices: Uint8Array}, shore: number) {
	const mesh = new DataView(terrain.vertices.buffer, terrain.vertices.byteOffset, terrain.vertices.byteLength)
	const order = new Uint16Array(terrain.indices.buffer, terrain.indices.byteOffset, terrain.indices.byteLength / 2)
	function point(i: number) {
		return Tuple.make(mesh.getInt16(i * 20, true), mesh.getInt16(i * 20 + 2, true), mesh.getInt16(i * 20 + 4, true))
	}
	const weld = MutableHashMap.empty<number, number>()
	const canonical = new Uint16Array(mesh.byteLength / 20)
	forRange(0, canonical.length, i => {
		const [x, y, z] = point(i)
		const key = (x * 65_536 + y) * 65_536 + z
		const at = pipe(
			weld,
			MutableHashMap.get(key),
			Option.getOrElse(() => i)
		)
		if (at === i) MutableHashMap.set(weld, key, i)
		canonical[i] = at
	})
	const adjacent = MutableHashMap.empty<number, readonly [number, number, number]>()
	const strokes = new Float32Array(order.length * 4)
	const cursor = {count: 0}
	function edge(i: number, j: number, n: readonly [number, number, number]) {
		const a = canonical[i] ?? 0
		const b = canonical[j] ?? 0
		const key = Number.min(a, b) * 65_536 + Number.max(a, b)
		const prev = Option.getOrUndefined(MutableHashMap.get(adjacent, key))
		if (Predicate.isUndefined(prev)) {
			MutableHashMap.set(adjacent, key, n)
			return
		}
		MutableHashMap.remove(adjacent, key)
		const timber = mesh.getUint16(i * 20 + 12, true) > 32_767
		if (n[0] * prev[0] + n[1] * prev[1] + n[2] * prev[2] >= (timber ? 0.79 : 0.951)) return
		const [x, y, z] = point(a)
		const [u, v, w] = point(b)
		const span = Math.hypot(u - x, v - y, w - z)
		if (Number.max(y, v) < 12 || span < (timber ? 48 : 148)) return
		// Full-width seams on the deck are drawn once by the material.
		if (timber && mesh.getInt16(i * 20 + 6, true) === 0 && Math.abs(u - x) > 790) return
		const seed = Math.abs(Math.sin(key * 13.19) * 1729) % 1
		strokes.set([x / 512, y / 512, z / 512, seed, u / 512, v / 512, w / 512, timber ? 1.08 : 0.87], cursor.count * 8)
		cursor.count += 1
	}
	forRange(shore / 3, order.length / 3, k => {
		const a = order[k * 3] ?? 0
		const b = order[Number.increment(k * 3)] ?? 0
		const c = order[k * 3 + 2] ?? 0
		const [x, y, z] = point(a)
		const [u, v, w] = point(b)
		const [l, m, n] = point(c)
		const nx = (v - y) * (n - z) - (w - z) * (m - y)
		const ny = (w - z) * (l - x) - (u - x) * (n - z)
		const nz = (u - x) * (m - y) - (v - y) * (l - x)
		const len = Math.hypot(nx, ny, nz)
		if (len === 0) return
		const normal = Tuple.make(nx / len, ny / len, nz / len)
		edge(a, b, normal)
		edge(b, c, normal)
		edge(c, a, normal)
	})
	return new Uint8Array(strokes.buffer, 0, cursor.count * 32)
}
