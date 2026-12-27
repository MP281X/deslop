// Reads the garden as `#sculpt/garden.ts` wrote it: three counts, nine numbers for each corner, then the lists of triangles.
import {Tuple} from 'effect'

import {BufferAttribute, BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, Mesh} from 'three'
import type {Material} from 'three'

import {forRange} from '#rules/math.ts'

// x, y, z, u, v, red, green, blue and the kind of face.
const STRIDE = 9
const HEAD = 12

export function readTerrace(file: ArrayBuffer) {
	const [corners = 0, drawn = 0, stone = 0] = new Uint32Array(file, 0, 3)
	const mixed = new Float32Array(file, HEAD, corners * STRIDE)
	const index = new Uint32Array(file, HEAD + mixed.byteLength, drawn)
	const position = new Float32Array(corners * 3)
	forRange(0, corners, corner => {
		position.set(mixed.subarray(corner * STRIDE, corner * STRIDE + 3), corner * 3)
	})
	return {index, mixed, position, solid: new Uint32Array(file, HEAD + mixed.byteLength + index.byteLength), stone}
}

// Stone and leaves first; light, water and spray over them, at the end.
export function buildTerrace(terrace: ReturnType<typeof readTerrace>, stone: Material, air: Material) {
	const corners = new InterleavedBuffer(terrace.mixed, STRIDE)
	const index = new BufferAttribute(terrace.index, 1)
	function part(start: number, count: number, paint: Material) {
		const geometry = new BufferGeometry()
			.setAttribute('position', new InterleavedBufferAttribute(corners, 3, 0))
			.setAttribute('uv', new InterleavedBufferAttribute(corners, 2, 3))
			.setAttribute('paint', new InterleavedBufferAttribute(corners, 4, 5))
			.setIndex(index)
		geometry.setDrawRange(start, count)
		const mesh = new Mesh(geometry, paint)
		mesh.frustumCulled = false
		return mesh
	}
	const ground = part(0, terrace.stone, stone)
	ground.renderOrder = -2
	const haze = part(terrace.stone, terrace.index.length - terrace.stone, air)
	haze.renderOrder = 12
	return Tuple.make(ground, haze)
}
