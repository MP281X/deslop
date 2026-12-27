import {Array, Number} from 'effect'

import {BufferGeometry, BufferAttribute} from 'three'

import {END} from '#places/foundry.ts'
import type {Causeway} from '#places/foundry.ts'
import {forRange} from '#rules/math.ts'

// Join the sampled cross sections directly. Neither the shader nor the collision surface approximates the other.
export function causeway(land: Causeway) {
	const count = (END - 7) * 22
	const xyz = new Float32Array(count * 3)
	const uv = new Float32Array(count * 2)
	const pigment = new Float32Array(count * 3)
	const modes = new Float32Array(count)
	const triangles = new Uint16Array((END - 8) * 66)
	const cursor = {base: 0, index: 0}
	function strip(left: number, right: number, low: number, high: number, mode: number) {
		forRange(8, Number.increment(END), z => {
			const row = land.section(z)
			const base: number = cursor.base
			xyz.set([row.x + row.w * left, row.y + low, z, row.x + row.w * right, row.y + high, z], base * 3)
			uv.set([left, 0, right, 1], base * 2)
			pigment.set([0.39, 0.31, 0.34, 0.44, 0.42, 0.47], base * 3)
			modes.set([mode, mode], base)
			if (z > 8) {
				triangles.set(
					[base - 2, base, Number.decrement(base), Number.decrement(base), base, Number.increment(base)],
					cursor.index
				)
				cursor.index += 6
			}
			cursor.base += 2
		})
	}
	strip(-1, 1, 0, 0, 1)
	Array.forEach([-1, 1], side => {
		strip(side, side, -2.1, 0, 0)
		strip(side, side, 0.7, 0.92, 0)
		strip(side, side * 1.04, 0.92, 0.92, 0)
		strip(side, side * 1.04, 0.7, 0.7, 0)
		strip(side * 1.04, side * 1.04, 0.7, 0.92, 0)
	})
	const geom = new BufferGeometry()
	geom.setAttribute('position', new BufferAttribute(xyz, 3))

	geom.setAttribute('pigment', new BufferAttribute(pigment, 3))
	geom.setAttribute('mode', new BufferAttribute(modes, 1))
	geom.setAttribute('uv', new BufferAttribute(uv, 2))
	geom.setIndex(new BufferAttribute(triangles, 1))
	geom.computeVertexNormals()
	return geom
}
