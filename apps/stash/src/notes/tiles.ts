import {Effect, Layer, Option, Stream} from 'effect'

import {Notes} from './server.ts'

import {Media} from '#media/server.ts'

// Scan once on startup, then draw only pictures newly committed. A failed drawing can still be made on demand.
export const layerDrawnTiles = Layer.effectDiscard(
	Effect.gen(function* () {
		const notes = yield* Notes
		const media = yield* Media
		yield* Stream.fromIterableEffect(
			notes.undrawn.pipe(
				Effect.tapError(error => Effect.logWarning('The pictures without a small copy could not be listed', error)),
				Effect.orElseSucceed(() => [])
			)
		).pipe(
			Stream.concat(notes.tiles),
			Stream.mapEffect(
				row =>
					Effect.ignore(
						notes.picture(row.noteId, row.position, {
							draw: Option.some({as: 'wall', make: media.tile}),
							revision: Option.some(row.folder)
						}),
						{log: 'Warn', message: 'A tile picture is no longer available'}
					),
				{concurrency: 2}
			),
			Stream.runDrain,
			Effect.forkScoped
		)
	})
)
