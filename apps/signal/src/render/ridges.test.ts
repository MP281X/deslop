import {assert, it} from '@effect/vitest'

import {ridges} from './ridges.ts'

it('welds split vertices, drawing a fold once but not the diagonal across a flat plane', () => {
	const vertices = new Uint8Array(120)
	const points = new DataView(vertices.buffer)
	// Two triangles with an edge in common, exported as six points at a UV seam.
	points.setInt16(2, 512, true)
	points.setInt16(20, 512, true)
	points.setInt16(22, 512, true)
	points.setInt16(60, 512, true)
	points.setInt16(62, 512, true)
	points.setInt16(82, 512, true)
	points.setInt16(102, 1024, true)
	const mesh = {indices: new Uint8Array(new Uint16Array([0, 1, 2, 3, 4, 5]).buffer), vertices}
	assert.strictEqual(ridges(mesh, 0).byteLength, 0)
	points.setInt16(104, 512, true)
	assert.strictEqual(ridges(mesh, 0).byteLength, 32)
	assert.strictEqual(ridges(mesh, 3).byteLength, 0)
})
