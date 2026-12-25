import {Array, Effect, Function, Layer, MutableHashSet, Option, Stream, Struct} from 'effect'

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
		// Each once: one that cannot be drawn is shown whole, and tried again when the server starts.
		const tried = MutableHashSet.empty<string>()
		yield* everySoOften(
			'Notes.drawTiles',
			{
				every: '1 hour',
				failed: 'The pictures without a small copy could not be listed',
				when: Stream.debounce(reactivity.stream(['notes'], Effect.void), '1 second')
			},
			Effect.gen(function* () {
				const undrawn = Array.filter(
					yield* notes.undrawn,
					row => !MutableHashSet.has(tried, `${row.folder}/${row.position}`)
				)
				yield* Effect.annotateCurrentSpan('pictures.count', undrawn.length)
				const [shown, gone] = yield* Effect.partition(
					undrawn,
					row => {
						MutableHashSet.add(tried, `${row.folder}/${row.position}`)
						// Only whether it was drawn: a round over many would hold every picture otherwise.
						return Effect.map(
							notes.picture(row.noteId, row.position, {
								draw: Option.some({as: 'wall', make: media.tile}),
								revision: Option.some(row.folder)
							}),
							Struct.get('small')
						)
					},
					{concurrency: 2}
				)
				yield* Effect.annotateCurrentSpan('pictures.gone', gone.length)
				return Array.some(shown, Function.identity)
			})
		)
	})
)
