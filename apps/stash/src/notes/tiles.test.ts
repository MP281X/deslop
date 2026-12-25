import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, Layer, Queue, Stream} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {Capture, NoteId} from './contract.ts'
import {Runs} from './runs.ts'
import {Notes} from './server.ts'
import {layerDrawnTiles} from './tiles.ts'

import {MediaError} from '#media/contract.ts'
import {Media} from '#media/server.ts'

// The notes on a fresh database and folder.
const notesLayer = Layer.unwrap(
	Effect.gen(function* () {
		return Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()).pipe(
			Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
			Layer.provideMerge(Runs.layer)
		)
	})
)

it.layer(Layer.provideMerge(notesLayer, NodeServices.layer))(test =>
	test.effect(
		'draws the small picture of each save once, also one that cannot be drawn',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const asked = yield* Queue.unbounded<number>()
			const media = Layer.mock(Media, {
				tile: Effect.fnUntraced(function* (image: {readonly bytes: Uint8Array}) {
					yield* Queue.offer(asked, image.bytes[0] ?? 0)
					if (image.bytes[0] === 1) return yield* MediaError.make({message: 'No picture.'})
					return new Uint8Array(image.bytes)
				})
			})
			yield* Layer.build(Layer.provide(layerDrawnTiles, media))
			const save = Effect.fnUntraced(function* (byte: number) {
				yield* notes.captureFile({
					body: Stream.make(new Uint8Array([byte])),
					id: NoteId.make(`6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c0${byte}`),
					type: 'image/jpeg'
				})
				yield* TestClock.adjust('1 second')
			})
			yield* save(1)
			assert.strictEqual(yield* Queue.take(asked), 1)
			yield* notes.capture(Capture.make({id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c09'), text: 'Words'}))
			yield* TestClock.adjust('1 second')
			yield* save(2)
			assert.strictEqual(yield* Queue.take(asked), 2)
			assert.strictEqual(yield* Queue.size(asked), 0)
		})
	)
)
