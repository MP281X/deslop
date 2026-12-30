import {Number} from 'effect'

import {forRange, larger, smaller} from './math.ts'

// The GLB contains a second, purely scenic ring of pillars and the wall
// across the south saddle. Open it without changing the source art, UVs,
// welded crease keys or the first 51 x 51 vertices used by the walker.
export function outside(x: number, z: number) {
	return x * x + z * z > 20 * 20 || (z > 9.7 && Math.abs(x + 2) < 3.65)
}

export function openSaddle(part: {readonly indices: Uint8Array; readonly vertices: Uint8Array}, first: number) {
	const xyz = new Int16Array(part.vertices.buffer, part.vertices.byteOffset, part.vertices.length / 2)
	const indices = new Uint16Array(part.indices.buffer, part.indices.byteOffset, part.indices.length / 2)
	const groups = new Uint32Array(xyz.length / 10)
	const bounds = new Float32Array(groups.length * 4)
	forRange(first, groups.length, i => {
		groups[i] = i
		bounds.set([Infinity, Infinity, -Infinity, -Infinity], 4 * i)
	})
	function root(k: number): number {
		const p = groups[k] ?? 0
		if (k === p) return k
		const parent = root(p)
		groups[k] = parent
		return parent
	}
	forRange(0, indices.length / 3, triangle => {
		const a = indices[triangle * 3] ?? 0
		if (a < first) return
		const id = root(a)
		groups[root(indices[Number.increment(triangle * 3)] ?? 0)] = id
		groups[root(indices[triangle * 3 + 2] ?? 0)] = id
	})
	forRange(first, groups.length, i => {
		const k = root(i) * 4
		const x = (xyz[i * 10] ?? 0) / 512
		const z = (xyz[i * 10 + 2] ?? 0) / 512
		bounds[k] = smaller(bounds[k] ?? 0, x)
		bounds[Number.increment(k)] = smaller(bounds[Number.increment(k)] ?? 0, z)
		bounds[k + 2] = larger(bounds[k + 2] ?? 0, x)
		bounds[k + 3] = larger(bounds[k + 3] ?? 0, z)
	})
	forRange(first, groups.length, i => {
		const k = root(i) * 4
		if (
			outside(
				((bounds[k] ?? 0) + (bounds[k + 2] ?? 0)) / 2,
				((bounds[Number.increment(k)] ?? 0) + (bounds[k + 3] ?? 0)) / 2
			)
		) {
			xyz[Number.increment(i * 10)] = -32 * 512
		}
	})
}
