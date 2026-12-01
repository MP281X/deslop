import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Exit, Fiber, FileSystem, Layer, Option, Queue, Ref, Stream, String, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- Reject writes in a scratch DB to exercise the two commit outcomes without changing the note service.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {Listing} from './server.ts'

import {NoteChange, NoteDetail, NoteId, NotesError, SavedTextLimit, TagName} from '#notes/contract.ts'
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

it.layer(ordinary)(test =>
	test.effect(
		'searches the committed index as a matching note is added, joined and removed',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			yield* notes.capture(USER, {id: FIRST, text: ARTICLE})
			const search = yield* view(listing.search('図書館 C++,'))
			assert.deepStrictEqual(yield* search.next, {removed: [], reset: true, upserted: []})
			yield* notes.capture(USER, {id: SECOND, text: '電子図書館 Ｃ＋＋\nhttps://t.co/short'})
			assert.deepStrictEqual(
				Array.map((yield* search.next).upserted, item => item.id),
				[SECOND]
			)
			yield* notes.resolved(SECOND, ARTICLE)
			const joined = yield* search.next
			assert.deepStrictEqual(
				Array.map(joined.upserted, item => item.id),
				[FIRST]
			)
			assert.deepStrictEqual(joined.removed, [SECOND])
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(yield* search.next, {removed: [FIRST], reset: false, upserted: []})
			assert.deepStrictEqual(yield* one(listing.search('… ?!')), {removed: [], reset: true, upserted: []})
		})
	)
)

it.layer(ordinary)(test =>
	test.effect(
		'keeps bounded saved text when a ready note has a summary but no body',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			const text = `**Taken as written**
${String.repeat(SavedTextLimit)('x')}`
			yield* notes.capture(USER, {id: FIRST, text})
			yield* notes.organized(FIRST, {...ORGANIZATION, body: ''}, text)
			const detail = yield* Effect.flatMap(one(listing.detail(FIRST)), present)
			assert.strictEqual(detail.item.status, 'ready')
			assert.strictEqual(detail.item.summary, ORGANIZATION.summary)
			assert.deepStrictEqual(detail.body, Option.none())
			assert.deepStrictEqual(detail.savedText, Option.some(String.slice(0, SavedTextLimit)(text)))
		})
	)
)

it.layer(ordinary)(test =>
	test.effect(
		'keeps the original location when short links join a later direct capture out of receipt order',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			const first = 'https://t.co/first#first'
			const tied = 'https://t.co/tied#tied'
			yield* notes.capture(USER, {id: SECOND, text: tied})
			yield* notes.capture(USER, {id: FIRST, text: first})
			yield* TestClock.adjust('7 millis')
			yield* notes.capture(USER, {id: THIRD, text: 'https://t.co/later#later'})
			yield* TestClock.adjust('8 millis')
			yield* notes.capture(USER, {id: COVERED, text: `${ARTICLE}#direct`})
			const reader = yield* view(listing.detail(COVERED))
			assert.deepStrictEqual(
				(yield* Effect.flatMap(reader.next, present)).item.openUrl,
				Option.some(`${ARTICLE}#direct`)
			)
			yield* notes.resolved(SECOND, ARTICLE)
			assert.deepStrictEqual((yield* Effect.flatMap(reader.next, present)).item.openUrl, Option.some(tied))
			yield* notes.resolved(FIRST, ARTICLE)
			assert.deepStrictEqual((yield* Effect.flatMap(reader.next, present)).item.openUrl, Option.some(first))
			yield* notes.resolved(THIRD, ARTICLE)
			const saved = yield* listing.list({cursor: Option.none(), limit: 10, query: ''})
			assert.strictEqual(saved.total, 1)
			assert.deepStrictEqual(
				Array.map(saved.items, note => [note.id, note.openUrl, note.url]),
				[[COVERED, Option.some(first), Option.some(ARTICLE)]]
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
		Array.last(paths),
		Option.flatMap(path => String.match(/\/media\/([a-f0-9]+)\//u)(path)),
		Option.flatMap(match => Array.get(match, 1)),
		Effect.fromOption
	)
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'keeps the saved cover on open, and Regenerate replaces it only with a usable first slide',
		Effect.fnUntraced(function* () {
			const color = yield* Ref.make(1)
			// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Only this fixture changes the same picture URL's answer.
			yield* Effect.provide(
				Effect.gen(function* () {
					const listing = yield* Listing
					const notes = yield* Notes
					yield* notes.capture(USER, {id: FIRST, text: CAPTURE})
					yield* notes.organized(FIRST, ORGANIZATION, CAPTURE)
					const cover = {bytes: Uint8Array.of(1), type: 'image/png'} as const
					yield* notes.storeImage(FIRST, cover)
					const saved = yield* Effect.fromOption((yield* notes.get(FIRST)).coverRevision)
					const reader = yield* view(listing.gallery(FIRST, ARTICLE))
					const initial = yield* reader.next
					const before = yield* revisionOf(initial)
					assert.deepStrictEqual(initial, [`/api/images/${FIRST}/${saved}`, `/api/notes/${FIRST}/media/${before}/1`])
					yield* Ref.set(color, 2)
					yield* listing.regenerate(USER, FIRST)
					const regenerated = yield* reader.next
					const after = yield* revisionOf(regenerated)
					assert.notStrictEqual(after, before)
					assert.deepStrictEqual(regenerated, [
						`/api/notes/${FIRST}/media/${after}/0`,
						`/api/notes/${FIRST}/media/${after}/1`
					])
					assert.deepStrictEqual((yield* listing.mediaFile(FIRST, after, 0)).bytes, Uint8Array.of(2))
					yield* Ref.set(color, 0)
					yield* listing.regenerate(USER, FIRST)
					assert.deepStrictEqual(
						yield* listing.mediaFile(FIRST, yield* Effect.flatMap(reader.next, revisionOf), 0),
						cover
					)
					yield* reader.close
				}),
				Layer.provide(
					fixture,
					Layer.mock(Sources, {
						image: () =>
							Effect.flatMap(Ref.get(color), value => {
								if (value === 0) return Effect.fail(NotesError.make({message: 'Picture not found.'}))
								return Effect.succeed({bytes: Uint8Array.of(value), type: 'image/png'} as const)
							}),
						photos: () => Effect.succeed(['https://example.com/first.png', 'https://example.com/second.png'])
					})
				)
			)
		})
	)
)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'a stale picture read publishes the current manifest to the open reader without serving it at the old revision',
		Effect.fnUntraced(function* () {
			const picture = yield* Ref.make('https://example.com/first.png')
			// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Only this fixture replaces the first slide after the manifest expires.
			yield* Effect.provide(
				Effect.gen(function* () {
					const listing = yield* Listing
					yield* (yield* Notes).capture(USER, {id: FIRST, text: CAPTURE})
					const reader = yield* view(listing.gallery(FIRST, ARTICLE))
					const before = yield* Effect.flatMap(reader.next, revisionOf)
					assert.instanceOf(yield* Effect.flip(listing.mediaFile(FIRST, before, 0)), NotesError)
					yield* Ref.set(picture, 'https://example.com/replacement.png')
					yield* TestClock.adjust('6 minutes')
					assert.instanceOf(yield* Effect.flip(listing.mediaFile(FIRST, before, 0)), NotesError)
					const after = yield* Effect.flatMap(reader.next, revisionOf)
					assert.notStrictEqual(after, before)
					assert.deepStrictEqual((yield* listing.mediaFile(FIRST, after, 0)).bytes, Uint8Array.of(2))
					yield* reader.close
				}),
				Layer.provide(
					fixture,
					Layer.mock(Sources, {
						image: url => {
							if (!String.endsWith('/replacement.png')(url)) {
								return Effect.fail(NotesError.make({message: 'Picture not found.'}))
							}
							return Effect.succeed({bytes: Uint8Array.of(2), type: 'image/png'} as const)
						},
						photos: () => Effect.map(Ref.get(picture), url => [url])
					})
				)
			)
		})
	)
)
