import {assert, describe, it} from '@effect/vitest'

import {Array, MutableRef, Number, Option, Struct} from 'effect'

import {noFaces} from './faces.ts'
import type {StretchRenderBody} from './streams.ts'
import {detectWaterfalls} from './waterfall.ts'

function packVertex(pos: readonly [number, number, number], normal: readonly [number, number, number], id = 0) {
	const buf = new ArrayBuffer(32)
	const f = new Float32Array(buf)
	const i8 = new Int8Array(buf)
	const u32 = new Uint32Array(buf)
	f.set(pos, 0)
	i8[12] = Number.round(normal[0] * 127, 0)
	i8[13] = Number.round(normal[1] * 127, 0)
	i8[14] = Number.round(normal[2] * 127, 0)
	u32[7] = id
	return new Uint8Array(buf)
}

function concatBytes(chunks: readonly Uint8Array[]) {
	const total = Number.sumAll(Array.map(chunks, Struct.get('byteLength')))
	const out = new Uint8Array(total)
	const offset = MutableRef.make(0)
	for (const chunk of chunks) {
		out.set(chunk, offset.current)
		offset.current += chunk.byteLength
	}
	return out
}

describe('waterfall detection', () => {
	it('finds steep coastal cliffs facing water and ignores flat inland terrain and tree crowns', () => {
		const landVerts = concatBytes([
			// Steep cliff facing +Z toward water at y = 10
			packVertex([0, 10, 0], [0, 0.05, 0.99]),
			packVertex([1, 10, 0], [0, 0.05, 0.99]),
			// Tree-crown wash (4096) and backing (2048) near water must be ignored
			packVertex([48, 12, 0], [0, 0.05, 0.99], 4096),
			packVertex([49, 12, 0], [0, 0.05, 0.99], 2048),
			// Flat ground should never spawn a waterfall
			packVertex([5, 10, 0], [0, 1, 0]),
			packVertex([6, 10, 0], [0, 1, 0])
		])
		const waterVerts = concatBytes([packVertex([0, 0, 8], [0, 1, 0]), packVertex([2, 0, 10], [0, 1, 0])])
		const body: StretchRenderBody = {
			layers: [
				{draws: [], faces: noFaces(), index: Option.none(), kind: 'land', vertex: landVerts},
				{draws: [], faces: noFaces(), index: Option.none(), kind: 'water', vertex: waterVerts}
			],
			light: Option.none(),
			mid: [0, 0, 0],
			origin: [10, 0, 20],
			seaLevel: 0,
			sheets: [],
			wind: [0, 0]
		}
		const falls = detectWaterfalls(body)
		assert.strictEqual(falls.length, 1)
		assert.isAbove(falls[0]?.drop ?? 0, 9)
		assert.isAbove(falls[0]?.nz ?? 0, 0.9)
	})

	it('returns empty when stretch has no open water', () => {
		const landVerts = concatBytes([packVertex([0, 12, 0], [0, 0, 1])])
		const body: StretchRenderBody = {
			layers: [{draws: [], faces: noFaces(), index: Option.none(), kind: 'land', vertex: landVerts}],
			light: Option.none(),
			mid: [0, 0, 0],
			origin: [0, 0, 0],
			seaLevel: 0,
			sheets: [],
			wind: [0, 0]
		}
		assert.strictEqual(detectWaterfalls(body).length, 0)
	})
})
