import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Exit,
	Fiber,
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
// oxlint-disable-next-line @deslop/lint/test-boundaries -- only the database can refuse a picture's row after its files are written.
import {SqlClient} from 'effect/sql'

import {Capture, Image, NoteId, NotesError, Organization, TagName} from './contract.ts'
import {WHOLE} from './pictures.ts'
import {Runs} from './runs.ts'
import {Notes} from './server.ts'

import {Listing} from '#listing/server.ts'
import {MediaError} from '#media/contract.ts'
import {exhaustedNotes} from '#organizing/notifications.ts'

// When every note here is first saved: the test clock's start.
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
	return Array.map(
		(yield* (yield* Listing).list({cursor: Option.none(), limit: 10, query, status: Option.none()})).items,
		Struct.get('id')
	)
})

// A note read whole with these pictures, filed under the tag.
const readWith = Effect.fnUntraced(function* (
	notes: Notes['Service'],
	pictures: readonly Uint8Array[],
	tag: string,
	id: NoteId = FIRST
) {
	yield* notes.read(id, {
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
		version: yield* notes.revision(id)
	})
})

it.layer(notesLayer)(test =>
	test.effect(
		'matches Unicode word prefixes in any case',
		Effect.fnUntraced(function* () {
			yield* (yield* Notes).capture(Capture.make({id: FIRST, text: 'Über den Wolken'}))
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
			yield* notes.capture(Capture.make({id: FIRST, text: 'Lentils with cumin'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'Cumin history'}))
			const first = yield* listing.list({cursor: Option.none(), limit: 1, query: 'CUMIN', status: Option.none()})
			assert.deepStrictEqual([Array.map(first.items, Struct.get('id')), first.total], [[SECOND], 2])
			assert.deepStrictEqual(
				Array.map(
					(yield* listing.list({cursor: first.next, limit: 1, query: 'cumin', status: Option.none()})).items,
					Struct.get('id')
				),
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
			yield* notes.capture(Capture.make({id: FIRST, text: '東京都の図書館 ガラス'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'Templates in C++'}))
			yield* notes.capture(Capture.make({id: THIRD, text: 'Pointers in C'}))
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
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/gear first'}))
			const share = Capture.make({id: SECOND, text: 'https://example.com/gear?utm_source=review second'})
			assert.deepStrictEqual(yield* notes.capture(share), {changed: true, id: FIRST})
			assert.deepStrictEqual(yield* notes.capture(share), {changed: false, id: FIRST})
			assert.deepStrictEqual(yield* found(''), [FIRST])
			assert.include((yield* notes.get(FIRST)).text, 'second')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'reads a failed note again when asked, and leaves any other note as it is',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/gone'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/waiting'}))
			yield* notes.fail(FIRST, {failure: 'Transient', issue: 'The post is gone.'}, yield* notes.revision(FIRST))
			assert.deepStrictEqual(yield* notes.capture(Capture.make({id: THIRD, text: 'https://example.com/gone'})), {
				changed: false,
				id: FIRST
			})
			assert.strictEqual((yield* notes.get(FIRST)).status, 'failed')
			const waiting = yield* notes.revision(SECOND)
			yield* notes.retry(FIRST)
			yield* notes.retry(SECOND)
			const retried = yield* notes.get(FIRST)
			assert.deepStrictEqual([retried.status, retried.issue], ['organizing', Option.none<string>()])
			assert.strictEqual(yield* notes.revision(SECOND), waiting)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'replaces a note’s pictures and tags with those of its latest read',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([1]), new Uint8Array([2])], 'interface')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 1)).image.bytes, new Uint8Array([2]))
			yield* readWith(notes, [new Uint8Array([3])], 'color')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, new Uint8Array([3]))
			assert.instanceOf(
				yield* Effect.flip(notes.picture(FIRST, 0, {...WHOLE, revision: Option.some('.read-stale')})),
				NotesError
			)
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 1)), NotesError)
			assert.deepStrictEqual(Array.map(yield* notes.tagEntries(), Struct.get('name')), ['color'])
			assert.strictEqual((yield* notes.get(FIRST)).status, 'ready')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'draws a picture small once, and shows it whole when it cannot be drawn',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([1])], 'interface')
			function drawn(draw: Effect.Effect<Uint8Array, MediaError>) {
				return notes.picture(FIRST, 0, {...WHOLE, draw: Option.some({as: 'wall', make: () => draw})})
			}
			const broken = Effect.fail(MediaError.make({message: 'No picture.', reason: Option.none()}))
			const small = {image: Image.make({bytes: new Uint8Array([9]), type: 'image/webp'}), small: true}
			assert.deepStrictEqual((yield* drawn(broken)).image.bytes, new Uint8Array([1]))
			assert.deepStrictEqual(yield* drawn(Effect.succeed(small.image.bytes)), small)
			assert.deepStrictEqual(yield* drawn(broken), small)
			yield* readWith(notes, [new Uint8Array([2])], 'interface')
			assert.deepStrictEqual((yield* drawn(broken)).image.bytes, new Uint8Array([2]))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves a newer share pending when the previous read answers or fails',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			const version = yield* notes.revision(FIRST)
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/post added'}))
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
			yield* notes.fail(FIRST, {failure: 'Transient', issue: 'Stale'}, version)
			const pending = yield* notes.get(FIRST)
			assert.deepStrictEqual([pending.status, pending.document], ['organizing', Option.none()])
			assert.deepStrictEqual(yield* found('added'), [FIRST])
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 0)), NotesError)
		})
	)
)

// Files whose rename ends, once done, whoever asked for it.
const layerStopping = Layer.effect(
	FileSystem.FileSystem,
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const stop = Effect.withFiber(fiber => {
			fiber.interruptUnsafe()
			return Effect.void
		})
		return {
			...fs,
			rename: Effect.fnUntraced(function* (from: string, to: string) {
				yield* fs.rename(from, to)
				yield* stop
			})
		}
	})
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves no picture on disk for an upload or a read that could not be saved',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const fs = yield* FileSystem.FileSystem
			const sql = yield* SqlClient.SqlClient
			const kept = Effect.map(
				Effect.all([fs.readDirectory(notes.directories.images), fs.readDirectory(notes.directories.pictures)], {
					concurrency: 1
				}),
				Array.map(Array.length)
			)
			function upload(to: Notes['Service']) {
				return to.captureFile({body: Stream.make(new Uint8Array([1])), id: FIRST, type: 'image/jpeg'})
			}
			const refuse = sql`CREATE TRIGGER refuse BEFORE INSERT ON note_pictures BEGIN SELECT RAISE(ABORT, 'full'); END`
			yield* refuse
			yield* Effect.flip(upload(notes))
			assert.deepStrictEqual(yield* kept, [0, 0])
			yield* sql`DROP TRIGGER refuse`
			// Called off once its photo is in place, before its note is saved.
			const stopped = yield* pipe(
				Notes.layer(notes.directories.root),
				Layer.fresh,
				Layer.provide(layerStopping),
				Layer.build,
				Effect.flatMap(context => pipe(Context.get(context, Notes), upload, Effect.forkChild)),
				Effect.flatMap(Fiber.await)
			)
			assert.isTrue(Exit.isFailure(stopped))
			assert.deepStrictEqual(yield* kept, [0, 0])
			assert.isTrue((yield* upload(notes)).inserted)
			assert.deepStrictEqual(yield* kept, [1, 1])
			yield* refuse
			yield* Effect.flip(readWith(notes, [new Uint8Array([2])], 'interface'))
			assert.deepStrictEqual(yield* kept, [1, 1])
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, new Uint8Array([1]))
			yield* sql`DROP TRIGGER refuse`
			yield* readWith(notes, [new Uint8Array([3])], 'interface')
			assert.deepStrictEqual(yield* kept, [1, 1])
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
			const results = yield* Effect.forEach(RACING, capture => notes.capture(capture), {concurrency: 8})
			for (const round of Array.chunksOf(results, 32)) {
				assert.strictEqual(HashSet.size(HashSet.fromIterable(Array.map(round, Struct.get('id')))), 1)
				assert.strictEqual(Array.countBy(round, Struct.get('changed')), 1)
			}
			const uploads = yield* Effect.all(
				Array.makeBy(32, index =>
					notes.captureFile({body: Stream.make(jpeg), id: fresh(200 + index), type: 'image/jpeg'})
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
			const first = yield* notes.capture(Capture.make({id: FIRST, text: 'https://x.com/alias/status/9 not final'}))
			const request = Capture.make({id: SECOND, text: 'https://twitter.com/renamed/status/9 do not publish'})
			assert.deepStrictEqual(yield* notes.capture(request), {changed: true, id: first.id})
			assert.deepStrictEqual(yield* notes.capture(request), {changed: false, id: first.id})
			assert.deepStrictEqual(
				yield* notes.capture(Capture.make({id: THIRD, text: 'https://x.com/i/status/9 not final'})),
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
				(text, index) => notes.capture(Capture.make({id: fresh(index), text})),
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
				return notes.captureFile({body: Stream.make(jpeg), id, type: 'image/jpeg'})
			}
			yield* notes.capture(Capture.make({id: FIRST, text: 'Plain words'}))
			assert.deepStrictEqual(yield* notes.capture(Capture.make({id: SECOND, text: 'Plain words'})), {
				changed: false,
				id: FIRST
			})
			assert.isTrue((yield* upload(fresh(1))).inserted)
			assert.deepStrictEqual(yield* upload(fresh(2)), {id: fresh(1), inserted: false})
			assert.deepStrictEqual(yield* upload(fresh(2)), {id: fresh(1), inserted: false})
			yield* notes.remove(FIRST)
			yield* notes.remove(fresh(1))
			const resends = [
				Effect.asVoid(notes.capture(Capture.make({id: SECOND, text: 'Plain words'}))),
				Effect.asVoid(upload(fresh(2))),
				Effect.asVoid(upload(fresh(1)))
			]
			for (const resend of resends) {
				assert.deepStrictEqual(Option.getOrUndefined((yield* Effect.flip(resend)).reason), 'Removed')
			}
			assert.deepStrictEqual(yield* notes.capture(Capture.make({id: THIRD, text: 'Plain words'})), {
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
			yield* (yield* Notes).capture(Capture.make({id: FIRST, text: 'A note - with dashes'}))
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
			yield* notes.capture(Capture.make({id: FIRST, text: 'First'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'Second'}))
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
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/huge'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/offline'}))
			yield* notes.fail(FIRST, {failure: 'Permanent', issue: 'Too large'}, yield* notes.revision(FIRST))
			yield* notes.fail(SECOND, {failure: 'Transient', issue: 'Offline'}, yield* notes.revision(SECOND))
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
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://www.tiktok.com/@lena/video/1'}))
			yield* readWith(notes, [], 'interface')
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://x.com/lena/status/2'}))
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
			yield* notes.capture(Capture.make({id: THIRD, text: 'Plain latest note'}))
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
			yield* notes.captureFile({body: Stream.make(jpeg), id: FIRST, type: 'image/jpeg'})
			yield* readWith(notes, [jpeg, jpeg], 'interface')
			const kept = [
				yield* fs.readDirectory(notes.directories.images),
				yield* fs.readDirectory(notes.directories.pictures)
			]
			// One picture that lost its folder, then a note whose id cannot be read.
			for (const damage of [
				sql`UPDATE note_pictures SET folder = NULL WHERE position = 0`,
				sql`INSERT INTO notes (id, createdAt, source, status, title, summary, text) VALUES ('damaged', 0, 'Note', 'ready', '', '', '')`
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
		'takes a deleted note from every reader at once',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://www.tiktok.com/@lena/video/1'}))
			yield* readWith(notes, [new Uint8Array([1])], 'interface')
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
			assert.deepStrictEqual(yield* seen(), [[FIRST], [FIRST], ['interface'], true, true, true])
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(yield* seen(), [[], [], [], false, false, false])
			// Deleted again, such as from another device, it says so.
			yield* Effect.flip(notes.remove(FIRST))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'deletes the files of a deleted note',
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
			yield* notes.captureFile({body: Stream.make(jpeg), id: FIRST, type: 'image/jpeg'})
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, jpeg)
			yield* readWith(notes, [jpeg], 'interface')
			assert.deepStrictEqual(yield* files(), [1, 1])
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(yield* files(), [0, 0])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'refuses a late resend of the save of a deleted note, and saves its link again as a new note',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/gear'}))
			yield* readWith(notes, [], 'interface')
			yield* notes.remove(FIRST)
			const late = yield* Effect.flip(notes.capture(Capture.make({id: FIRST, text: 'https://example.com/gear'})))
			assert.deepStrictEqual(late.reason, Option.some('Removed'))
			assert.deepStrictEqual(yield* found(''), [])
			assert.deepStrictEqual(yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/gear'})), {
				changed: true,
				id: SECOND
			})
			assert.deepStrictEqual(yield* found(''), [SECOND])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves every other note whole while one is saved, fails, is read again and is deleted',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const failed = Effect.fnUntraced(function* (id: NoteId) {
				yield* notes.fail(id, {failure: 'Transient', issue: 'The post is gone.'}, yield* notes.revision(id))
			})
			// The read again that a passing failure schedules.
			const readAgain = Effect.fnUntraced(function* (id: NoteId) {
				yield* notes.retry(id, Option.some(yield* notes.revision(id)))
			})
			// The other note has everything a change could take from it: a picture, a tag and a failure read again once.
			yield* notes.capture(Capture.make({id: SECOND, text: 'Lentils with cumin'}))
			yield* readWith(notes, [new Uint8Array([2])], 'cooking', SECOND)
			yield* failed(SECOND)
			yield* readAgain(SECOND)
			yield* failed(SECOND)
			const other = Effect.all([notes.get(SECOND), notes.picture(SECOND, 0), found('#cooking')], {concurrency: 1})
			const before = yield* other
			const steps = [
				['saved', notes.capture(Capture.make({id: FIRST, text: 'https://example.com/gear'}))],
				[
					'shared again with more words',
					notes.capture(Capture.make({id: THIRD, text: 'https://example.com/gear Buy one'}))
				],
				['failed', failed(FIRST)],
				['read again by itself', readAgain(FIRST)],
				['failed twice', failed(FIRST)],
				['asked again', notes.retry(FIRST)],
				['read', readWith(notes, [new Uint8Array([1])], 'interface')],
				['deleted', notes.remove(FIRST)]
			] as const
			for (const step of steps) {
				yield* step[1]
				assert.deepStrictEqual(yield* other, before, step[0])
			}
		})
	)
)
