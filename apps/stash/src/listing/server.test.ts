import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Fiber, FileSystem, Layer, Option, Stream, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {Listing} from './server.ts'

import {Capture, ListVersion, NoteId} from '#notes/contract.ts'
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
			const events = yield* until(listing.events(Option.none()), SECOND)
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
		'tells a reader that opens again only what it missed, a deleted note included, and starts over from a version another run gave',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			const opened = Effect.fnUntraced(function* (version: Option.Option<ListVersion>) {
				return yield* Effect.flatMap(Stream.runHead(listing.events(version)), Effect.fromOption)
			})
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Grid layouts'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Colour pairs'}))
			const held = yield* opened(Option.none())
			const idle = yield* opened(Option.some(held.version))
			assert.deepStrictEqual([idle.reset, idle.upserted, idle.removed], [false, [], []])
			yield* notes.remove(FIRST)
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Bento grids'}))
			const missed = yield* opened(Option.some(held.version))
			assert.deepStrictEqual(
				[missed.reset, Array.map(missed.upserted, Struct.get('id')), missed.removed],
				[false, [THIRD], [FIRST]]
			)
			const other = ListVersion.make({epoch: 'another run', version: missed.version.version})
			assert.isTrue((yield* opened(Option.some(other))).reset)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'lists and pages every other note when one row cannot be read',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			const sql = yield* SqliteClient.SqliteClient
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Grid layouts'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Colour pairs'}))
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Bento grids'}))
			yield* sql`UPDATE notes SET status = 'unheard of', createdAt = 2 WHERE id = ${SECOND}`
			yield* sql`UPDATE notes SET createdAt = 1 WHERE id = ${FIRST}`
			const listed = yield* Effect.flatMap(Stream.runHead(listing.events(Option.none())), Effect.fromOption)
			assert.deepStrictEqual(Array.map(listed.upserted, Struct.get('id')), [FIRST, THIRD])
			const page = yield* listing.list({cursor: Option.none(), limit: 2, query: '', status: Option.none()})
			assert.deepStrictEqual(Array.map(page.items, Struct.get('id')), [FIRST])
			const rest = yield* listing.list({cursor: page.next, limit: 2, query: '', status: Option.none()})
			assert.deepStrictEqual(Array.map(rest.items, Struct.get('id')), [THIRD])
			// An id that cannot be read hides no other note either.
			yield* sql`UPDATE notes SET id = 'damaged' WHERE id = ${SECOND}`
			const first = yield* listing.list({cursor: Option.none(), limit: 1, query: '', status: Option.none()})
			assert.deepStrictEqual(Array.map(first.items, Struct.get('id')), [FIRST])
			const last = yield* listing.list({cursor: first.next, limit: 1, query: '', status: Option.none()})
			assert.deepStrictEqual(Array.map(last.items, Struct.get('id')), [THIRD])
			const resumed = yield* Effect.flatMap(
				Stream.runHead(listing.events(Option.some(listed.version))),
				Effect.fromOption
			)
			assert.isFalse(resumed.reset)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'lists what is stuck, alone or among the notes a query matches',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			const sql = yield* SqliteClient.SqliteClient
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Grid layouts'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Colour pairs'}))
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Bento grids'}))
			yield* sql`UPDATE notes SET status = 'failed' WHERE id <> ${THIRD}`
			const stuck = Effect.fnUntraced(function* (query: string) {
				const page = yield* listing.list({cursor: Option.none(), limit: 10, query, status: Option.some('failed')})
				return [page.total, pipe(page.items, Array.map(Struct.get('id')), Array.sort(String.Order))]
			})
			assert.deepStrictEqual(yield* stuck(''), [2, [FIRST, SECOND]])
			assert.deepStrictEqual(yield* stuck('grid'), [1, [FIRST]])
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'finds by from: the notes whose link comes from that site or kind',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://www.youtube.com/watch?v=abc'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://twitter.com/lena/status/1'}))
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Bento grids'}))
			const found = Effect.fnUntraced(function* (query: string) {
				return Array.map(
					(yield* listing.list({cursor: Option.none(), limit: 10, query, status: Option.none()})).items,
					Struct.get('id')
				)
			})
			assert.deepStrictEqual(yield* found('from:youtube'), [FIRST])
			assert.deepStrictEqual(yield* found('from:x'), [SECOND])
			assert.deepStrictEqual(yield* found('from:website'), [FIRST])
			assert.deepStrictEqual(yield* found('from:tube'), [])
		})
	)
)
