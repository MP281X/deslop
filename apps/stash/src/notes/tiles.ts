import {Array, Effect, Layer, Option, Stream} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {everySoOften} from '@deslop/runtime/server/rounds'

import {Notes} from './server.ts'

import {Media} from '#media/server.ts'

// Draws each tile's small picture once its save is kept, so the wall never waits for one and the save never does either. Two at a time, which leaves half the drawing to whoever asks for a picture meanwhile.
export const layerDrawnTiles = Layer.effectDiscard(
	Effect.gen(function* () {
		const notes = yield* Notes
		const media = yield* Media
		const reactivity = yield* Reactivity.Reactivity
		yield* everySoOften(
			'Notes.drawTiles',
			{
				every: '1 hour',
				failed: 'The pictures without a small copy could not be listed',
				when: Stream.debounce(reactivity.stream(['notes'], Effect.void), '1 second')
			},
			Effect.gen(function* () {
				const undrawn = yield* notes.undrawn
				yield* Effect.annotateCurrentSpan('pictures.count', undrawn.length)
				yield* Effect.forEach(
					undrawn,
					row =>
						Effect.ignore(
							notes.picture(row.noteId, row.position, {
								draw: Option.some({as: 'wall', make: media.tile}),
								revision: Option.some(row.folder)
							}),
							{log: 'Info', message: 'A picture went before its small copy was drawn'}
						),
					{concurrency: 2, discard: true}
				)
				return Array.isReadonlyArrayNonEmpty(undrawn)
			})
		)
	})
)
