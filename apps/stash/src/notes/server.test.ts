import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Effect,
	FileSystem,
	HashSet,
	Layer,
	Option,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {Capture, Image, NoteChange, NoteId, NotesError, Organization, TagName} from './contract.ts'
import {Runs} from './runs.ts'
import {Notes} from './server.ts'

import {Listing} from '#listing/server.ts'
import {exhaustedNotes} from '#organizing/notifications.ts'

const USER = UserId.make('github:1')
// When every note here is first saved: the test clock's start.
const SAVED = DateTime.makeUnsafe(0)
const FIRST = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const SECOND = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02')
const THIRD = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c03')

// The notes and their listing on a fresh database and folder; no worker reads them.
const notesLayer = Layer.provideMerge(
	Layer.unwrap(
		Effect.gen(function* () {
			return Listing.layer.pipe(
				Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
				Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
				Layer.provideMerge(Runs.layer)
			)
		})
	),
	NodeServices.layer
)

const found = Effect.fnUntraced(function* (query: string) {
	return Array.map((yield* (yield* Listing).list({cursor: Option.none(), limit: 10, query})).items, Struct.get('id'))
})

// A note read whole with these pictures, filed under the tag.
const readWith = Effect.fnUntraced(function* (notes: Notes['Service'], pictures: readonly Uint8Array[], tag: string) {
	yield* notes.read(FIRST, {
		author: Option.none(),
		document: 'A post',
		organization: Organization.make({
			definitions: [],
			lessons: [],
			summary: 'Summary',
			tags: [TagName.make(tag)],
			title: 'Title'
		}),
		pictures: Array.map(pictures, bytes => Image.make({bytes, type: 'image/png'})),
		version: yield* notes.revision(FIRST)
	})
})

it.layer(notesLayer)(test =>
	test.effect(
		'matches Unicode word prefixes in any case',
		Effect.fnUntraced(function* () {
			yield* (yield* Notes).capture(USER, Capture.make({id: FIRST, text: 'Über den Wolken'}))
			for (const query of ['über', 'Über', 'ÜB']) assert.deepStrictEqual(yield* found(query), [FIRST])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'searches every word and paginates matching notes newest first',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Lentils with cumin'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Cumin history'}))
			const first = yield* listing.list({cursor: Option.none(), limit: 1, query: 'CUMIN'})
			assert.deepStrictEqual([Array.map(first.items, Struct.get('id')), first.total], [[SECOND], 2])
			assert.deepStrictEqual(
				Array.map((yield* listing.list({cursor: first.next, limit: 1, query: 'cumin'})).items, Struct.get('id')),
				[FIRST]
			)
			assert.deepStrictEqual(yield* found('cumin lentils !'), [FIRST])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'finds words inside unspaced Japanese, either kana spelling, and tells c++ from c',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: '東京都の図書館 ガラス'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Templates in C++'}))
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Pointers in C'}))
			assert.deepStrictEqual(yield* found('図書館'), [FIRST])
			assert.deepStrictEqual(yield* found(String.normalize('NFD')('ガラス')), [FIRST])
			assert.deepStrictEqual(yield* found('c++'), [SECOND])
			assert.deepStrictEqual(yield* found('c'), [THIRD, SECOND])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'joins a share of a saved link to its note, and a resend of that share changes nothing',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/gear first'}))
			const share = Capture.make({id: SECOND, text: 'https://example.com/gear?utm_source=review second'})
			assert.deepStrictEqual(yield* notes.capture(USER, share), {changed: true, id: FIRST})
			assert.deepStrictEqual(yield* notes.capture(USER, share), {changed: false, id: FIRST})
			assert.deepStrictEqual(yield* found(''), [FIRST])
			assert.include((yield* notes.get(FIRST)).text, 'second')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'reads a failed note again for whoever asked, and leaves any other note as it is',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const other = UserId.make('github:2')
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/gone'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://example.com/waiting'}))
			yield* notes.persist(
				FIRST,
				NoteChange.cases.fail.make({failure: 'Transient', issue: 'The post is gone.'}),
				yield* notes.revision(FIRST)
			)
			assert.deepStrictEqual(yield* notes.capture(other, Capture.make({id: THIRD, text: 'https://example.com/gone'})), {
				changed: false,
				id: FIRST
			})
			assert.strictEqual((yield* notes.get(FIRST)).status, 'failed')
			yield* notes.retry(other, FIRST)
			yield* notes.retry(other, SECOND)
			const retried = yield* notes.get(FIRST)
			assert.deepStrictEqual(
				[retried.status, retried.requester, retried.issue],
				['organizing', other, Option.none<string>()]
			)
			assert.strictEqual((yield* notes.get(SECOND)).requester, USER)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'replaces a note’s pictures and tags with those of its latest read',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([1]), new Uint8Array([2])], 'interface')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 1)).bytes, new Uint8Array([2]))
			yield* readWith(notes, [new Uint8Array([3])], 'color')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).bytes, new Uint8Array([3]))
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 0, Option.some('.read-stale'))), NotesError)
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 1)), NotesError)
			assert.deepStrictEqual(Array.map(yield* notes.tagEntries(), Struct.get('name')), ['color'])
			assert.strictEqual((yield* notes.get(FIRST)).status, 'ready')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves a newer share pending when the previous read answers or fails',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/post'}))
			const version = yield* notes.revision(FIRST)
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://example.com/post added'}))
			yield* notes.read(FIRST, {
				author: Option.none(),
				document: 'Stale',
				organization: Organization.make({
					definitions: [],
					lessons: [],
					summary: '',
					tags: [TagName.make('interface')],
					title: 'Old'
				}),
				pictures: [Image.make({bytes: new Uint8Array([8]), type: 'image/png'})],
				version
			})
			yield* notes.persist(FIRST, NoteChange.cases.fail.make({failure: 'Transient', issue: 'Stale'}), version)
			const pending = yield* notes.get(FIRST)
			assert.deepStrictEqual([pending.status, pending.document], ['organizing', Option.none()])
			assert.deepStrictEqual(yield* found('added'), [FIRST])
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 0)), NotesError)
		})
	)
)

function fresh(index: number) {
	return NoteId.make(`7a2d0c41-5e6f-4a8b-9c0d-${String.padStart(index.toString(16), 12, '0')}`)
}

// Every note, and how many wait for a worker; each waiting note is one organization job.
const saved = Effect.fnUntraced(function* () {
	const notes = yield* Notes
	const ids = yield* found('')
	return {
		notes: ids.length,
		waiting: (yield* Effect.filter(ids, id => Effect.map(notes.get(id), note => note.status === 'organizing'))).length
	}
})

// Thirty-two shares of each post, link and text, each under a new id, sent eight at a time.
const RACING = Array.flatMap(
	[
		['https://x.com/alias/status/123', 'https://twitter.com/other/status/123?s=20', 'https://x.com/i/web/status/123'],
		['https://example.com/drawer?utm_source=share', 'https://example.com/drawer'],
		['https://www.youtube.com/watch?v=abcd1234567', 'https://youtu.be/abcd1234567'],
		['Revisit this idea', 'Revisit this idea\n']
	],
	(texts, round) =>
		Array.makeBy(32, index => Capture.make({id: fresh(round * 32 + index), text: texts[index % texts.length] ?? ''}))
)

it.layer(notesLayer)(test =>
	test.effect(
		'keeps one note and one job for racing shares of one post, link, text or photo',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
			const results = yield* Effect.forEach(RACING, capture => notes.capture(USER, capture), {concurrency: 8})
			for (const round of Array.chunksOf(results, 32)) {
				assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(round, Struct.get('id')))), 1)
				assert.strictEqual(Array.countBy(round, Struct.get('changed')), 1)
			}
			const uploads = yield* Effect.all(
				Array.makeBy(32, index =>
					notes.captureFile(USER, {body: Stream.make(jpeg), id: fresh(200 + index), type: 'image/jpeg'})
				),
				{concurrency: 8}
			)
			assert.strictEqual(Array.countBy(uploads, Struct.get('inserted')), 1)
			assert.deepStrictEqual(yield* saved(), {notes: 5, waiting: 5})
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'keeps each comment once as written, and query and hash routes apart',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const first = yield* notes.capture(
				USER,
				Capture.make({id: FIRST, text: 'https://x.com/alias/status/9 not final'})
			)
			const request = Capture.make({id: SECOND, text: 'https://twitter.com/renamed/status/9 do not publish'})
			assert.deepStrictEqual(yield* notes.capture(USER, request), {changed: true, id: first.id})
			assert.deepStrictEqual(yield* notes.capture(USER, request), {changed: false, id: first.id})
			assert.deepStrictEqual(
				yield* notes.capture(USER, Capture.make({id: THIRD, text: 'https://x.com/i/status/9 not final'})),
				{changed: false, id: first.id}
			)
			assert.strictEqual((yield* notes.get(FIRST)).text, 'https://x.com/alias/status/9 not final\ndo not publish')
			const apart = [
				'https://x.com/search?q=type',
				'https://x.com/search?q=color',
				'https://example.org/#/a',
				'https://example.org/#/b',
				'https://example.org/page?rev=1',
				'https://example.org/page?rev=2'
			]
			const kept = yield* Effect.forEach(
				apart,
				(text, index) => notes.capture(USER, Capture.make({id: fresh(index), text})),
				{concurrency: 1}
			)
			assert.isTrue(Array.every(kept, Struct.get('changed')))
			assert.strictEqual((yield* found('')).length, 1 + apart.length)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'refuses a late resend of a deleted note’s duplicate, and saves a new share of it again',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const jpeg = new Uint8Array([0xff, 0xd8, 9, 0xff, 0xd9])
			function upload(id: NoteId) {
				return notes.captureFile(USER, {body: Stream.make(jpeg), id, type: 'image/jpeg'})
			}
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'Plain words'}))
			assert.deepStrictEqual(yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Plain words'})), {
				changed: false,
				id: FIRST
			})
			assert.isTrue((yield* upload(fresh(1))).inserted)
			assert.deepStrictEqual(yield* upload(fresh(2)), {id: fresh(1), inserted: false})
			assert.deepStrictEqual(yield* upload(fresh(2)), {id: fresh(1), inserted: false})
			yield* notes.remove(FIRST, SAVED)
			yield* notes.remove(fresh(1), SAVED)
			yield* TestClock.adjust('15 minutes')
			const sql = yield* SqliteClient.SqliteClient
			yield* pipe(
				sql.reactive(['notes'], sql`SELECT id FROM notes`),
				Stream.filter(Array.isReadonlyArrayEmpty),
				Stream.runHead
			)
			const resends = [
				Effect.asVoid(notes.capture(USER, Capture.make({id: SECOND, text: 'Plain words'}))),
				Effect.asVoid(upload(fresh(2))),
				Effect.asVoid(upload(fresh(1)))
			]
			for (const resend of resends) {
				assert.deepStrictEqual(Option.getOrUndefined((yield* Effect.flip(resend)).reason), 'Removed')
			}
			assert.deepStrictEqual(yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Plain words'})), {
				changed: true,
				id: THIRD
			})
			assert.isTrue((yield* upload(fresh(3))).inserted)
			assert.strictEqual((yield* found('')).length, 2)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'lists every note for no query, and none for a query of words search cannot use, as the web does',
		Effect.fnUntraced(function* () {
			yield* (yield* Notes).capture(USER, Capture.make({id: FIRST, text: 'A note - with dashes'}))
			assert.deepStrictEqual(yield* found(''), [FIRST])
			for (const query of ['-', '#', '— !']) assert.deepStrictEqual(yield* found(query), [])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'stamps each read after every read already stored, so a page never passes over a late commit',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'First'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'Second'}))
			for (const id of [FIRST, SECOND]) {
				yield* notes.read(id, {
					author: Option.none(),
					document: 'A post',
					organization: Organization.make({
						definitions: [],
						lessons: [],
						summary: '',
						tags: [TagName.make('interface')],
						title: 'A'
					}),
					pictures: [],
					version: yield* notes.revision(id)
				})
			}
			const first = yield* notes.get(FIRST)
			const second = yield* notes.get(SECOND)
			assert.isTrue(Option.isSome(first.readAt) && Option.isSome(second.readAt))
			assert.isTrue(
				Option.getOrThrow(second.readAt).epochMilliseconds > Option.getOrThrow(first.readAt).epochMilliseconds
			)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'schedules another read for a passing failure and none for a permanent one',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/huge'}))
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://example.com/offline'}))
			yield* notes.persist(
				FIRST,
				NoteChange.cases.fail.make({failure: 'Permanent', issue: 'Too large'}),
				yield* notes.revision(FIRST)
			)
			yield* notes.persist(
				SECOND,
				NoteChange.cases.fail.make({failure: 'Transient', issue: 'Offline'}),
				yield* notes.revision(SECOND)
			)
			const permanent = yield* notes.get(FIRST)
			const passing = yield* notes.get(SECOND)
			assert.deepStrictEqual([permanent.failure, Option.isNone(permanent.retryAt)], [Option.some('Permanent'), true])
			assert.deepStrictEqual([passing.failure, Option.isSome(passing.retryAt)], [Option.some('Transient'), true])
			// Unscheduled at zero retries, the permanent failure is still not one whose automatic retries ran out.
			assert.strictEqual(permanent.retries, 0)
			assert.deepStrictEqual(yield* exhaustedNotes, [])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'reads the latest saved note directly, optionally filtered by source and tag',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const empty = yield* Effect.flip(notes.latest({source: Option.none(), tag: Option.none()}))
			assert.instanceOf(empty, NotesError)
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://www.tiktok.com/@lena/video/1'}))
			yield* readWith(notes, [], 'interface')
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://x.com/lena/status/2'}))
			yield* notes.read(SECOND, {
				author: Option.none(),
				document: 'An X post',
				organization: Organization.make({
					definitions: [],
					lessons: [],
					summary: 'X summary',
					tags: [TagName.make('typography')],
					title: 'X title'
				}),
				pictures: [],
				version: yield* notes.revision(SECOND)
			})
			yield* notes.capture(USER, Capture.make({id: THIRD, text: 'Plain latest note'}))
			assert.strictEqual((yield* notes.latest({source: Option.none(), tag: Option.none()})).id, THIRD)
			assert.strictEqual((yield* notes.latest({source: Option.some('X'), tag: Option.none()})).id, SECOND)
			assert.strictEqual((yield* notes.latest({source: Option.some('TikTok'), tag: Option.none()})).id, FIRST)
			assert.strictEqual(
				(yield* notes.latest({source: Option.none(), tag: Option.some(TagName.make('#Interface'))})).id,
				FIRST
			)
			assert.strictEqual(
				(yield* notes.latest({source: Option.some('X'), tag: Option.some(TagName.make('typography'))})).id,
				SECOND
			)
			const unmatched = yield* Effect.flip(
				notes.latest({source: Option.some('TikTok'), tag: Option.some(TagName.make('typography'))})
			)
			assert.instanceOf(unmatched, NotesError)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'starts with a damaged note without letting go of any saved picture',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const sql = yield* SqliteClient.SqliteClient
			const fs = yield* FileSystem.FileSystem
			const jpeg = new Uint8Array([0xff, 0xd8, 9, 0xff, 0xd9])
			yield* notes.captureFile(USER, {body: Stream.make(jpeg), id: FIRST, type: 'image/jpeg'})
			yield* readWith(notes, [jpeg, jpeg], 'interface')
			const kept = [
				yield* fs.readDirectory(notes.directories.images),
				yield* fs.readDirectory(notes.directories.pictures)
			]
			// One picture that lost its folder, then a note whose id cannot be read.
			for (const damage of [
				sql`UPDATE note_pictures SET folder = NULL WHERE position = 0`,
				sql`INSERT INTO notes (id, createdAt, requester, source, status, title, summary, text) VALUES ('damaged', 0, ${USER}, 'Note', 'ready', '', '', '')`
			]) {
				yield* damage
				yield* pipe(Notes.layer(notes.directories.root), Layer.fresh, Layer.build)
				assert.deepStrictEqual(
					[yield* fs.readDirectory(notes.directories.images), yield* fs.readDirectory(notes.directories.pictures)],
					kept
				)
			}
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'hides a deleted note from every reader at once, and brings it back whole',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://www.tiktok.com/@lena/video/1'}))
			yield* readWith(notes, [new Uint8Array([1])], 'interface')
			const before = yield* notes.get(FIRST)
			const seen = Effect.fnUntraced(function* () {
				return [
					yield* found(''),
					yield* found('#interface'),
					Array.map(yield* notes.tagEntries(), Struct.get('name')),
					Option.isSome(yield* notes.findNote(FIRST)),
					Option.isSome(yield* Effect.option(notes.picture(FIRST, 0))),
					Option.isSome(yield* Effect.option(notes.latest({source: Option.none(), tag: Option.none()})))
				]
			})
			const shown = [[FIRST], [FIRST], ['interface'], true, true, true]
			assert.deepStrictEqual(yield* seen(), shown)
			assert.isTrue(yield* notes.remove(FIRST, SAVED))
			assert.deepStrictEqual(yield* seen(), [[], [], [], false, false, false])
			yield* TestClock.adjust('20 seconds')
			assert.isFalse(yield* notes.remove(FIRST, SAVED))
			yield* TestClock.adjust('14 minutes')
			assert.isTrue(yield* notes.restore(FIRST))
			assert.deepStrictEqual(yield* seen(), shown)
			yield* TestClock.adjust('15 minutes')
			assert.deepStrictEqual(yield* notes.get(FIRST), before)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'deletes a note for good once its time to undo is over, and keeps its files until then',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const fs = yield* FileSystem.FileSystem
			const files = Effect.fnUntraced(function* () {
				return [
					(yield* fs.readDirectory(notes.directories.images)).length,
					(yield* fs.readDirectory(notes.directories.pictures)).length
				]
			})
			const jpeg = new Uint8Array([0xff, 0xd8, 9, 0xff, 0xd9])
			const gone = yield* Deferred.make<void>()
			yield* notes.captureFile(USER, {body: Stream.make(jpeg), id: FIRST, type: 'image/jpeg'})
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).bytes, jpeg)
			yield* readWith(notes, [jpeg], 'interface')
			yield* notes.remove(FIRST, SAVED)
			const stop = (yield* Reactivity.Reactivity).registerUnsafe(['notes'], () => {
				Deferred.doneUnsafe(gone, Effect.void)
			})
			yield* Effect.addFinalizer(() => Effect.sync(stop))
			yield* TestClock.adjust('899 seconds')
			assert.deepStrictEqual(yield* files(), [1, 1])
			assert.isFalse(yield* Deferred.isDone(gone))
			yield* TestClock.adjust('1 second')
			yield* Deferred.await(gone)
			assert.isFalse(yield* notes.restore(FIRST))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'keeps a deleted note that is saved again, and refuses a late resend of the save that made it',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/gear'}))
			yield* readWith(notes, [], 'interface')
			yield* notes.remove(FIRST, SAVED)
			const late = yield* Effect.flip(notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/gear'})))
			assert.deepStrictEqual(late.reason, Option.some('Removed'))
			assert.deepStrictEqual(yield* found(''), [])
			assert.deepStrictEqual(yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://example.com/gear'})), {
				changed: true,
				id: FIRST
			})
			yield* TestClock.adjust('15 minutes')
			assert.deepStrictEqual(yield* found(''), [FIRST])
			assert.strictEqual((yield* notes.get(FIRST)).title, 'Title')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'takes no note saved again for a delete of its earlier save, however late that comes',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/gear'}))
			assert.isTrue(yield* notes.remove(FIRST, SAVED))
			// In the same millisecond, too.
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://example.com/gear'}))
			const late = yield* Effect.flip(notes.remove(FIRST, SAVED))
			assert.instanceOf(late, NotesError)
			yield* TestClock.adjust('16 minutes')
			assert.deepStrictEqual(yield* found(''), [FIRST])
			const again = yield* notes.get(FIRST)
			assert.isTrue(yield* notes.remove(FIRST, again.createdAt))
			// Undo brings back that very save.
			assert.isTrue(yield* notes.restore(FIRST))
			assert.deepStrictEqual((yield* notes.get(FIRST)).createdAt, again.createdAt)
			// A late Undo of the first delete does not bring back the later save once that is deleted.
			assert.isTrue(yield* notes.remove(FIRST, again.createdAt))
			assert.isFalse(yield* notes.restore(FIRST, Option.some(SAVED)))
			assert.deepStrictEqual(yield* found(''), [])
			assert.isTrue(yield* notes.restore(FIRST, Option.some(again.createdAt)))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'reads a deleted note whose read failed again once it is saved again, with the new words',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, Capture.make({id: FIRST, text: 'https://example.com/gear'}))
			yield* notes.persist(
				FIRST,
				NoteChange.cases.fail.make({failure: 'Permanent', issue: 'Too large'}),
				yield* notes.revision(FIRST)
			)
			yield* notes.remove(FIRST, SAVED)
			yield* notes.capture(USER, Capture.make({id: SECOND, text: 'https://example.com/gear for the trip'}))
			const again = yield* notes.get(FIRST)
			assert.strictEqual(again.status, 'organizing')
			assert.include(again.text, 'for the trip')
		})
	)
)
