import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Exit, Fiber, FileSystem, Layer, Option, Queue, Ref, Stream, String, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- Reject writes in a scratch DB to exercise the two commit outcomes without changing the note service.
import {SqlClient} from 'effect/sql'

import {UserId} from '@deslop/runtime/shared/auth'

import {Listing} from './server.ts'

import {NoteChange, NoteDetail, NoteId, SavedTextLimit, TagName} from '#notes/contract.ts'
import type {NotesError} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Sources} from '#sources/server.ts'

const ARTICLE = 'https://x.com/fixture/status/1'
const USER = UserId.make('github:1')
const FIRST = NoteId.make('11111111-1111-4111-8111-111111111111')
const SECOND = NoteId.make('22222222-2222-4222-8222-222222222222')
const THIRD = NoteId.make('33333333-3333-4333-8333-333333333333')
const FAILED = NoteId.make('44444444-4444-4444-8444-444444444444')
const COVERED = NoteId.make('55555555-5555-4555-8555-555555555555')
const CAPTURE = `Saved words\n${ARTICLE}`

const ORGANIZATION = {
	body: 'Organized body',
	definitions: [],
	screenText: 'Image text',
	summary: 'Summary',
	tags: [TagName.make('topic')],
	title: 'Organized title',
	topics: 'Indexed topics'
}

const fixture = Layer.unwrap(
	Effect.gen(function* () {
		return pipe(
			Listing.layer,
			Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
			Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
			Layer.provide(Runs.layer)
		)
	})
)

const ordinary = Layer.provide(fixture, [NodeServices.layer, Layer.mock(Sources, {})])

function one<A, E>(stream: Stream.Stream<A, E>) {
	return pipe(stream, Stream.runHead, Effect.flatMap(Effect.fromOption))
}

function present(found: NoteDetail) {
	return pipe(found, Option.liftPredicate(NoteDetail.isAnyOf(['Present'])), Effect.fromOption)
}

const view = Effect.fnUntraced(function* <A>(stream: Stream.Stream<A, NotesError>) {
	const values = yield* Queue.unbounded<A>()
	return {
		close: Fiber.interrupt(
			yield* pipe(
				stream,
				Stream.runForEach(value => Queue.offer(values, value)),
				Effect.forkScoped
			)
		),
		next: Queue.take(values)
	}
})

it.layer(NodeServices.layer)(test =>
	test.effect(
		'opens two readers before art, replaces saved text once, and reconnects to the latest body',
		Effect.fnUntraced(function* () {
			const gate = yield* Deferred.make<void>()
			// oxlint-disable-next-line effecttsgo/strict-effect-provide -- A test-specific stand-in holds gallery discovery at a gate.
			yield* Effect.provide(
				Effect.gen(function* () {
					const listing = yield* Listing
					const notes = yield* Notes
					const captured = `${CAPTURE} ${String.repeat(SavedTextLimit)('a')}`
					yield* notes.capture(USER, {id: FIRST, text: captured})
					const slowArt = yield* Effect.forkScoped(one(listing.gallery(FIRST, ARTICLE)))
					const first = yield* view(listing.detail(FIRST))
					const second = yield* view(listing.detail(FIRST))
					const pending = yield* Effect.flatMap(first.next, present)
					assert.deepStrictEqual(pending, yield* second.next)
					assert.strictEqual(pending.item.status, 'organizing')
					assert.deepStrictEqual(pending.body, Option.none())
					assert.deepStrictEqual(pending.savedText, Option.some(String.slice(0, SavedTextLimit)(captured)))
					yield* notes.capture(USER, {id: SECOND, text: 'Unrelated capture'})
					yield* notes.organized(FIRST, ORGANIZATION, captured)
					const ready = yield* Effect.flatMap(first.next, present)
					assert.deepStrictEqual(ready, yield* second.next)
					assert.deepStrictEqual([ready.body, ready.savedText], [Option.some(ORGANIZATION.body), Option.none()])
					yield* Deferred.succeed(gate, undefined)
					assert.strictEqual((yield* Fiber.join(slowArt)).length, 1)
					yield* first.close
					yield* notes.capture(USER, {id: THIRD, text: `${ARTICLE} appended`})
					const amended = yield* Effect.flatMap(second.next, present)
					assert.deepStrictEqual(amended.body, Option.some(`${ORGANIZATION.body}\n> appended`))
					assert.deepStrictEqual(yield* one(listing.detail(FIRST)), amended)
				}),
				Layer.provide(
					fixture,
					Layer.mock(Sources, {photos: () => Effect.as(Deferred.await(gate), ['https://example.com/fixture.png'])})
				)
			)
		})
	)
)

it.layer(ordinary)(test => {
	test.effect(
		'follows a chain of merge successors and then reports removal, not a missing note',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			yield* notes.capture(USER, {id: FIRST, text: 'https://t.co/first'})
			yield* notes.capture(USER, {id: SECOND, text: 'https://t.co/second'})
			yield* notes.capture(USER, {id: THIRD, text: ARTICLE})
			const selected = yield* view(listing.detail(FIRST))
			assert.isTrue(NoteDetail.isAnyOf(['Present'])(yield* selected.next))
			yield* notes.resolved(FIRST, 'https://t.co/second')
			assert.deepStrictEqual(yield* selected.next, NoteDetail.cases.Joined.make({into: SECOND}))
			yield* notes.resolved(SECOND, ARTICLE)
			assert.deepStrictEqual(yield* selected.next, NoteDetail.cases.Joined.make({into: THIRD}))
			assert.deepStrictEqual(
				Option.map(yield* one(listing.saveActivity(FIRST)), state => state.noteId),
				Option.some(THIRD)
			)
			yield* notes.remove(THIRD)
			assert.deepStrictEqual(yield* selected.next, NoteDetail.cases.Removed.make({}))
			assert.deepStrictEqual(yield* one(listing.detail(FIRST)), NoteDetail.cases.Removed.make({}))
			assert.deepStrictEqual(yield* one(listing.saveActivity(FIRST)), Option.none())
		})
	)

	test.effect(
		'projects a failed writeback without changing saved words or claiming it organized',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			const sql = yield* SqlClient.SqlClient
			yield* notes.capture(USER, {id: FAILED, text: CAPTURE})
			const reader = yield* view(listing.detail(FAILED))
			yield* reader.next
			yield* sql`CREATE TRIGGER refuse_outcome BEFORE UPDATE ON notes
				WHEN new.status IN ('failed', 'ready') BEGIN SELECT raise(ABORT, 'outcome refused'); END`
			assert.isTrue(Exit.isFailure(yield* Effect.exit(notes.organized(FAILED, ORGANIZATION, CAPTURE))))
			assert.isTrue(Exit.isFailure(yield* Effect.exit(notes.persist(FAILED, NoteChange.cases.stop.make({})))))
			const failed = yield* Effect.flatMap(reader.next, present)
			assert.deepStrictEqual(failed.savedText, Option.some(CAPTURE))
			assert.deepStrictEqual(failed.item.issue, Option.some('The result could not be saved.'))
			assert.strictEqual(failed.item.status, 'failed')
			assert.strictEqual((yield* notes.get(FAILED)).status, 'organizing')
			assert.deepStrictEqual(
				Option.map(yield* one(listing.saveActivity(FAILED)), state => state.status),
				Option.some('failed')
			)
			yield* notes.regenerate(USER, FAILED)
			assert.strictEqual((yield* Effect.flatMap(reader.next, present)).item.status, 'organizing')
		})
	)

	test.effect(
		'publishes different cover bytes under different revisions and keeps the old cover on rollback',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			const sql = yield* SqlClient.SqlClient
			yield* notes.capture(USER, {id: COVERED, text: 'Saved cover'})
			const first = {bytes: Uint8Array.of(1), type: 'image/png'} as const
			const second = {bytes: Uint8Array.of(2), type: 'image/png'} as const
			const selected = yield* view(listing.detail(COVERED))
			yield* selected.next
			yield* notes.storeImage(COVERED, first)
			const before = yield* Effect.fromOption((yield* Effect.flatMap(selected.next, present)).item.coverRevision)
			assert.deepStrictEqual(yield* notes.image(COVERED, before), first)
			yield* notes.storeImage(COVERED, first)
			yield* sql`CREATE TRIGGER refuse_cover BEFORE UPDATE ON notes
				WHEN new.coverRevision != old.coverRevision BEGIN SELECT raise(ABORT, 'cover refused'); END`
			assert.isTrue(Exit.isFailure(yield* Effect.exit(notes.storeImage(COVERED, second))))
			assert.deepStrictEqual(yield* notes.image(COVERED, before), first)
			yield* sql`DROP TRIGGER refuse_cover`
			yield* notes.storeImage(COVERED, second)
			const after = yield* Effect.fromOption((yield* Effect.flatMap(selected.next, present)).item.coverRevision)
			assert.notStrictEqual(after, before)
			assert.isTrue(Exit.isFailure(yield* Effect.exit(notes.image(COVERED, before))))
			assert.deepStrictEqual(yield* notes.image(COVERED, after), second)
		})
	)
})

function revisionOf(paths: readonly string[]) {
	return pipe(
		Array.head(paths),
		Option.flatMap(path => String.match(/\/media\/([a-f0-9]+)\//u)(path)),
		Option.flatMap(match => Array.get(match, 1)),
		Effect.fromOption
	)
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'Regenerate replaces the active gallery even if the source reuses its picture URLs',
		Effect.fnUntraced(function* () {
			const color = yield* Ref.make(1)
			// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Only this fixture changes the same picture URL's bytes.
			yield* Effect.provide(
				Effect.gen(function* () {
					const listing = yield* Listing
					const notes = yield* Notes
					yield* notes.capture(USER, {id: FIRST, text: CAPTURE})
					yield* notes.organized(FIRST, ORGANIZATION, CAPTURE)
					const reader = yield* view(listing.gallery(FIRST, ARTICLE))
					const before = yield* Effect.flatMap(reader.next, revisionOf)
					assert.deepStrictEqual((yield* listing.mediaFile(FIRST, before, 0)).bytes, Uint8Array.of(1))
					yield* Ref.set(color, 2)
					yield* listing.regenerate(USER, FIRST)
					const after = yield* Effect.flatMap(reader.next, revisionOf)
					assert.notStrictEqual(after, before)
					assert.deepStrictEqual((yield* listing.mediaFile(FIRST, after, 0)).bytes, Uint8Array.of(2))
					yield* reader.close
				}),
				Layer.provide(
					fixture,
					Layer.mock(Sources, {
						image: () => Effect.map(Ref.get(color), value => ({bytes: Uint8Array.of(value), type: 'image/png'})),
						photos: () => Effect.succeed(['https://example.com/fixture.png'])
					})
				)
			)
		})
	)
)
