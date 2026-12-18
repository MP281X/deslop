import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Fiber, FileSystem, Layer, Option, Stream, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {Listing} from './server.ts'

import {Capture, NoteId} from '#notes/contract.ts'
import type {NotesError, NotesEvent} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'

const USER = UserId.make('github:1')
const FIRST = NoteId.make('11111111-1111-4111-8111-111111111111')
const SECOND = NoteId.make('22222222-2222-4222-8222-222222222222')
const THIRD = NoteId.make('33333333-3333-4333-8333-333333333333')

const fixture = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			return Listing.layer.pipe(
				Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
				Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
				Layer.provide(Runs.layer)
			)
		})
	),
	NodeServices.layer
)

// The events of a stream up to the first that carries the note, once the stream has said what it starts from.
const until = Effect.fnUntraced(function* (stream: Stream.Stream<NotesEvent, NotesError>, id: NoteId) {
	const watching = yield* Deferred.make<void>()
	const seen = yield* stream.pipe(
		Stream.tap(() => Deferred.succeed(watching, undefined)),
		Stream.takeUntil(event => Array.some(event.upserted, item => item.id === id)),
		Stream.runCollect,
		Effect.forkChild
	)
	yield* Deferred.await(watching)
	return seen
})

it.layer(fixture)(test =>
	test.effect(
		'starts the list from every note, then sends each new one as it commits',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Grid layouts'}))
			const events = yield* until(listing.events, SECOND)
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Colour pairs'}))
			const [initial, ...rest] = yield* Fiber.join(events)
			assert.deepStrictEqual([initial?.reset, Array.map(initial?.upserted ?? [], Struct.get('id'))], [true, [FIRST]])
			assert.deepStrictEqual(
				Array.flatMap(rest, event => Array.map(event.upserted, Struct.get('id'))),
				[SECOND]
			)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'sends a search only the notes that match it',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const events = yield* until((yield* Listing).search('grid'), THIRD)
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Colour pairs'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Grid layouts'}))
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Bento grids'}))
			assert.deepStrictEqual(
				pipe(
					yield* Fiber.join(events),
					Array.flatMap(event => Array.map(event.upserted, Struct.get('id'))),
					Array.sort(String.Order)
				),
				[SECOND, THIRD]
			)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'finds by from: the notes whose link comes from that site or kind, as the offline search does',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://www.youtube.com/watch?v=abc'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://twitter.com/lena/status/1'}))
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Bento grids'}))
			const found = Effect.fnUntraced(function* (query: string) {
				return Array.map((yield* listing.list({cursor: Option.none(), limit: 10, query})).items, Struct.get('id'))
			})
			assert.deepStrictEqual(yield* found('from:youtube'), [FIRST])
			assert.deepStrictEqual(yield* found('from:x'), [SECOND])
			assert.deepStrictEqual(yield* found('from:website'), [FIRST])
			assert.deepStrictEqual(yield* found('from:tube'), [])
		})
	)
)
