import {assert, it} from '@effect/vitest'

import {ridges} from './ridges.ts'

it('wraps the marked edge to the start of its triangle and seeds it with the welded IDs', () => {
	const vertices = new Int16Array(60)
	// The last triangle closes from vertex 5 to 3, copies of 1 and 0.
	vertices[10] = 512
	vertices[50] = 512
	vertices[56] = -1
	const strokes = ridges(
		{
			indices: new Uint8Array(new Uint16Array([0, 1, 2, 0, 2, 4, 3, 4, 5]).buffer),
			vertices: new Uint8Array(vertices.buffer)
		},
		{count: 1, edges: new Uint8Array([0, 1]), weld: new Uint8Array(new Uint16Array([0, 0, 0, 3, 0, 4]).buffer)}
	)
	const seed = Math.abs(Math.sin(13.19) * 1729) % 1
	assert.deepStrictEqual(new Float32Array(strokes.buffer), new Float32Array([1, 0, 0, seed, 0, 0, 0, 1.08]))
})
