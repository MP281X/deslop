// Downloaded once after the first picture. Both bodies keep their own paint and cloth.
// Each record is six counts, the four word-aligned mesh buffers and two mirror cuts and the group cut.
import {Effect} from 'effect'

import {HERO_LOOK, FOE_LOOK} from './looks.ts'
import slimUrl from './slim.bin?url'

import type {CastRenderer} from '#render/cast.ts'
import {atNum} from '#rules/math.ts'
import type {WorkerBackend} from '#stretch/loader.ts'

export const loadSlim = Effect.fn('Slim.loadSlim')(function* (backend: WorkerBackend, cast: CastRenderer) {
	const bytes = yield* backend.download(slimUrl)
	const unpacked = yield* Effect.promise(() =>
		new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
	)
	const cursor = {offset: 0}
	function take(size: number) {
		const start: number = cursor.offset
		cursor.offset += Math.ceil(size / 4) * 4
		return new Uint8Array(unpacked, start, size)
	}
	for (const look of [HERO_LOOK, FOE_LOOK]) {
		const head = new Uint32Array(unpacked, cursor.offset, 6)
		cursor.offset += head.byteLength
		const points = atNum(head, 0)
		const corners = atNum(head, 1)
		const strokes = atNum(head, 2)
		const verts = take(points * 24)
		const flat = take(points * 8)
		const index = take(corners * 2)
		const lines = take(strokes * 60)
		const full = take(atNum(head, 3) * 2)
		const dim = take(atNum(head, 4) * 2)
		const far = take(atNum(head, 5) * 2)
		cast.slim(look, {flat, index, strokes: lines, verts}, full, dim, far)
	}
})
