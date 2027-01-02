import {Effect} from 'effect'

import {HERO_LOOK, FOE_LOOK} from './looks.ts'
import {Seams} from './sewn.ts'
import slimUrl from './slim.bin?url'

import type {Cast} from '#render/cast.ts'
// Downloaded alongside the first stretch. Both bodies keep their own paint and cloth.
// Each record is six counts, the four word-aligned mesh buffers and two mirror cuts and the group cut.
import type {WorkerBackend} from '#stretch/loader.ts'

export const loadSlim = Effect.fn('Slim.loadSlim')(function* (backend: WorkerBackend, cast: Cast) {
	const bytes = yield* backend.download(slimUrl)
	const unpacked = yield* Effect.promise(() =>
		new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
	)
	const seams = new Seams(unpacked)
	for (const look of [HERO_LOOK, FOE_LOOK]) {
		const [points = 0, corners = 0, strokes = 0, whole = 0, mirrored = 0, grouped = 0] = new Uint32Array(
			seams.take(24).buffer
		)
		const mesh = seams.mesh({corners, points, strokes})
		const full = seams.told(whole, 2)
		const dim = seams.told(mirrored, 2)
		const far = seams.told(grouped, 2)
		cast.slim(look, {dim, far, full, mesh})
	}
})
