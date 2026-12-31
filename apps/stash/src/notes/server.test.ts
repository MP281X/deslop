import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Deferred,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	HashSet,
	Layer,
	Number,
	Option,
	Queue,
	Ref,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {Capture, Image, Lesson, NoteId, NotesError, Organization, TagName} from './contract.ts'
import {migrations} from './migrations.ts'
import {WHOLE} from './pictures.ts'
import type {Asked} from './pictures.ts'
import {Runs} from './runs.ts'
import {Notes} from './server.ts'

import {Listing} from '#listing/server.ts'
import {MediaError} from '#media/contract.ts'
import {exhaustedNotes} from '#organizing/notifications.ts'

const TIKTOK = 'https://www.tiktok.com/@lena/video/7311'
// When every note here is first saved: the test clock's start.
const FIRST = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const SECOND = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02')
const THIRD = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c03')
const FOURTH = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c04')
const FIFTH = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c05')

class Directory extends Context.Service<Directory, string>()('@deslop/stash/notes/server.test/Directory') {}

// The folders pictures are kept in, one per note that has any.
const folders = Effect.gen(function* () {
	return yield* (yield* FileSystem.FileSystem).readDirectory(`${yield* Directory}/pictures`)
})

// The files of the only folder.
const filesOfFolder = Effect.gen(function* () {
	return yield* (yield* FileSystem.FileSystem).readDirectory(
		`${yield* Directory}/pictures/${Array.join(yield* folders, '')}`
	)
})

// The notes and their listing on a fresh database and folder; no worker reads them.
const notesOnFiles = Layer.unwrap(
	Effect.gen(function* () {
		const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
		return Listing.layer.pipe(
			Layer.provideMerge(Notes.layer(directory)),
			Layer.provideMerge(Layer.succeed(Directory, directory)),
			Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
			Layer.provideMerge(Runs.layer)
		)
	})
)
const notesLayer = Layer.provideMerge(notesOnFiles, NodeServices.layer)

const found = Effect.fnUntraced(function* (query: string) {
	return Array.map(
		(yield* (yield* Listing).list({limit: 10, offset: 0, query, status: Option.none()})).items,
		Struct.get('id')
	)
})

// A note read whole with these pictures, filed under the tag.
const readWith = Effect.fnUntraced(function* (
	notes: Notes['Service'],
	pictures: readonly Uint8Array[],
	tag: string,
	options: {id?: NoteId; text?: string} = {}
) {
	const id = options.id ?? FIRST
	yield* notes.read(id, {
		author: Option.none(),
		document: 'A post',
		organization: Organization.make({
			lessons: [],
			note: '',
			summary: 'Summary',
			tags: [TagName.make(tag)],
			title: 'Title'
		}),
		pictures: Array.map(pictures, bytes => Image.make({bytes, type: 'image/png'})),
		text: options.text ?? (yield* notes.get(id)).text
	})
})

it.layer(notesLayer)(test =>
	test.effect(
		'matches a word in any case and form',
		Effect.fnUntraced(function* () {
			yield* (yield* Notes).capture(Capture.make({id: FIRST, text: 'Über den Wolken, two sidebars'}))
			for (const query of ['über', 'ÜBER', 'sidebar']) assert.deepStrictEqual(yield* found(query), [FIRST])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'finds the notes with any of the words and pages them from the best match, not the newest',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(Capture.make({id: FIRST, text: 'Lentils with cumin'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'Cumin history'}))
			yield* notes.capture(Capture.make({id: THIRD, text: 'Bread'}))
			const page = {limit: 1, query: 'CUMIN lentils unheard !', status: Option.none()}
			const first = yield* listing.list({...page, offset: 0})
			assert.deepStrictEqual([Array.map(first.items, Struct.get('id')), first.total], [[FIRST], 2])
			const rest = yield* listing.list({...page, offset: Option.getOrThrow(first.next)})
			assert.deepStrictEqual(Array.map(rest.items, Struct.get('id')), [SECOND])
			assert.deepStrictEqual(Array.map(yield* listing.items([FIRST, THIRD, SECOND]), Struct.get('id')), [
				FIRST,
				THIRD,
				SECOND
			])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'puts a word in the title before one in the written note, and that before one in the post',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const read = Effect.fnUntraced(function* (id: NoteId, input: {document: string; note: string; title: string}) {
				yield* notes.capture(Capture.make({id, text: `https://example.com/${id}`}))
				yield* notes.read(id, {
					author: Option.none(),
					document: input.document,
					organization: Organization.make({
						lessons: [Lesson.make({heading: 'Layout', rule: 'Mind the gutter'})],
						note: input.note,
						summary: 'Summary',
						tags: [TagName.make('interface')],
						title: input.title
					}),
					pictures: [],
					text: (yield* notes.get(id)).text
				})
			})
			yield* read(FIRST, {document: 'A post', note: 'Short', title: 'Scrollbars'})
			yield* read(SECOND, {document: 'A post', note: 'Room for a scrollbar', title: 'Pages'})
			yield* read(THIRD, {document: 'scrollbar scrollbar scrollbar', note: 'Short', title: 'Pages'})
			assert.deepStrictEqual(yield* found('scrollbar'), [FIRST, SECOND, THIRD])
			assert.deepStrictEqual(yield* found('#interface'), [THIRD, SECOND, FIRST])
			assert.strictEqual((yield* found('gutters')).length, 3)
			assert.instanceOf(yield* Effect.flip(found('scrollbar #colours')), NotesError)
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
			assert.deepStrictEqual(yield* found('c'), [THIRD])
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
			yield* notes.fail(FIRST, {failure: 'Transient', issue: 'The post is gone.'}, (yield* notes.get(FIRST)).text)
			assert.deepStrictEqual(yield* notes.capture(Capture.make({id: THIRD, text: 'https://example.com/gone'})), {
				changed: false,
				id: FIRST
			})
			assert.strictEqual((yield* notes.get(FIRST)).status, 'failed')
			const waiting = yield* notes.get(SECOND)
			yield* notes.retry(FIRST)
			yield* notes.retry(SECOND)
			const retried = yield* notes.get(FIRST)
			assert.deepStrictEqual([retried.status, retried.issue], ['organizing', Option.none<string>()])
			assert.deepStrictEqual(yield* notes.get(SECOND), waiting)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'replaces a note’s pictures with those of its latest read, and files it anew',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([1]), new Uint8Array([2])], 'interface')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 1)).image.bytes, new Uint8Array([2]))
			yield* readWith(notes, [new Uint8Array([3])], 'colors-fonts')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, new Uint8Array([3]))
			assert.instanceOf(
				yield* Effect.flip(notes.picture(FIRST, 0, {...WHOLE, revision: Option.some('.read-stale')})),
				NotesError
			)
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 1)), NotesError)
			assert.deepStrictEqual([yield* found('#interface'), yield* found('#colors-fonts')], [[], [FIRST]])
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
			const broken = Effect.fail(MediaError.make({message: 'No picture.'}))
			const small = {image: Image.make({bytes: new Uint8Array([9]), type: 'image/webp'}), small: true}
			const waiting = Effect.map(notes.undrawn, Array.map(Struct.pick(['noteId', 'position'])))
			assert.deepStrictEqual((yield* drawn(broken)).image.bytes, new Uint8Array([1]))
			assert.deepStrictEqual(yield* waiting, [{noteId: FIRST, position: 0}])
			assert.deepStrictEqual(yield* drawn(Effect.succeed(small.image.bytes)), small)
			assert.deepStrictEqual(yield* waiting, [])
			assert.deepStrictEqual(yield* drawn(broken), small)
			yield* readWith(notes, [new Uint8Array([2])], 'interface')
			assert.lengthOf(yield* waiting, 1)
			assert.deepStrictEqual((yield* drawn(broken)).image.bytes, new Uint8Array([2]))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'draws distinct pictures of one note in parallel without blocking whole reads, and deduplicates one tile',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([1]), new Uint8Array([2])], 'interface')
			const entered0 = yield* Deferred.make<void>()
			const entered1 = yield* Deferred.make<void>()
			const release = yield* Deferred.make<void>()
			const calls = yield* Ref.make(0)
			function draw(position: number, entered: Deferred.Deferred<void>, out: number) {
				return notes.picture(FIRST, position, {
					...WHOLE,
					draw: Option.some({
						as: 'wall',
						make: Effect.fnUntraced(function* () {
							yield* Ref.update(calls, Number.increment)
							yield* Deferred.succeed(entered, undefined)
							yield* Deferred.await(release)
							return new Uint8Array([out])
						})
					})
				})
			}
			const first = yield* Effect.forkChild(draw(0, entered0, 10))
			const duplicate = yield* Effect.forkChild(draw(0, entered0, 10))
			const second = yield* Effect.forkChild(draw(1, entered1, 20))
			// Both distinct positions enter `make` concurrently; a whole read also completes while they are paused.
			yield* Deferred.await(entered0)
			yield* Deferred.await(entered1)
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, new Uint8Array([1]))
			yield* Deferred.succeed(release, undefined)
			assert.deepStrictEqual((yield* Fiber.join(first)).image.bytes, new Uint8Array([10]))
			assert.deepStrictEqual((yield* Fiber.join(duplicate)).image.bytes, new Uint8Array([10]))
			assert.deepStrictEqual((yield* Fiber.join(second)).image.bytes, new Uint8Array([20]))
			assert.strictEqual(yield* Ref.get(calls), 2)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'writes no cached tile to a discarded folder when a note is read again or deleted mid-draw',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([1])], 'interface')
			const [original] = yield* folders
			const started = yield* Deferred.make<void>()
			const release = yield* Deferred.make<void>()
			const inflight = yield* Effect.forkChild(
				notes.picture(FIRST, 0, {
					...WHOLE,
					draw: Option.some({
						as: 'wall',
						make: Effect.fnUntraced(function* () {
							yield* Deferred.succeed(started, undefined)
							yield* Deferred.await(release)
							return new Uint8Array([9])
						})
					})
				})
			)
			yield* Deferred.await(started)
			yield* readWith(notes, [new Uint8Array([2])], 'interface')
			yield* Deferred.succeed(release, undefined)
			assert.deepStrictEqual((yield* Fiber.join(inflight)).image.bytes, new Uint8Array([9]))
			const afterReread = yield* folders
			assert.lengthOf(afterReread, 1)
			assert.notStrictEqual(afterReread[0], original)
			// Same race against deletion: the deleted folder must stay gone.
			const startedDelete = yield* Deferred.make<void>()
			const releaseDelete = yield* Deferred.make<void>()
			const deleting = yield* Effect.forkChild(
				notes.picture(FIRST, 0, {
					...WHOLE,
					draw: Option.some({
						as: 'wall',
						make: Effect.fnUntraced(function* () {
							yield* Deferred.succeed(startedDelete, undefined)
							yield* Deferred.await(releaseDelete)
							return new Uint8Array([8])
						})
					})
				})
			)
			yield* Deferred.await(startedDelete)
			yield* notes.remove(FIRST)
			yield* Deferred.succeed(releaseDelete, undefined)
			assert.deepStrictEqual((yield* Fiber.join(deleting)).image.bytes, new Uint8Array([8]))
			assert.deepStrictEqual(yield* folders, [])
		})
	)
)

it.effect(
	'removes a note’s pictures only once those being read or kept are done',
	Effect.fnUntraced(function* () {
		const reached = yield* Queue.unbounded<void>()
		// Long enough for a removal that did not wait to delete the folder first.
		const pause = Queue.offer(reached, undefined).pipe(
			// oxlint-disable-next-line @deslop/lint/test-synchronization -- Nothing says that a removal is still waiting; only a broken lock would need the time.
			Effect.andThen(Effect.sleep('100 millis')),
			TestClock.withLive
		)
		const slowFiles = Layer.effect(
			FileSystem.FileSystem,
			Effect.map(FileSystem.FileSystem, fs => ({
				...fs,
				readFile: (file: string) =>
					pause.pipe(
						Effect.when(Effect.succeed(String.endsWith(file, '/0'))),
						// oxlint-disable-next-line @deslop/lint/test-boundaries -- The real file, read late.
						Effect.andThen(fs.readFile(file))
					),
				rename: (from: string, to: string) => Effect.andThen(pause, fs.rename(from, to))
			}))
		)
		const notes = Context.get(
			yield* Layer.build(notesOnFiles.pipe(Layer.provideMerge(slowFiles), Layer.provideMerge(NodeServices.layer))),
			Notes
		)
		const small: Asked = {...WHOLE, draw: Option.some({as: 'wall', make: () => Effect.succeed(new Uint8Array([9]))})}
		// Every picture pauses at its read, and a small one again as it is kept.
		for (const step of [
			{asked: WHOLE, bytes: [1], id: FIRST, pauses: 1},
			{asked: small, bytes: [9], id: SECOND, pauses: 2},
			{asked: small, bytes: [9], id: THIRD, pauses: 1}
		]) {
			yield* notes.capture(Capture.make({id: step.id, text: `https://example.com/${step.id}`}))
			yield* readWith(notes, [new Uint8Array([1])], 'interface', {id: step.id})
			const picture = yield* Effect.forkChild(notes.picture(step.id, 0, step.asked))
			yield* Queue.takeN(reached, step.pauses)
			yield* notes.remove(step.id)
			assert.deepStrictEqual((yield* Fiber.join(picture)).image.bytes, new Uint8Array(step.bytes))
		}
	}, Effect.scoped)
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves a newer share pending when the previous read answers or fails',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			const text = (yield* notes.get(FIRST)).text
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/post added'}))
			yield* notes.read(FIRST, {
				author: Option.none(),
				document: 'Stale',
				organization: Organization.make({
					lessons: [],
					note: '',
					summary: '',
					tags: [TagName.make('interface')],
					title: 'Old'
				}),
				pictures: [Image.make({bytes: new Uint8Array([8]), type: 'image/png'})],
				text
			})
			yield* notes.fail(FIRST, {failure: 'Transient', issue: 'Stale'}, text)
			const pending = yield* notes.get(FIRST)
			assert.deepStrictEqual([pending.status, pending.document], ['organizing', Option.none()])
			assert.deepStrictEqual(yield* found('added'), [FIRST])
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 0)), NotesError)
			// Once it is read, a failure that comes late hits nothing.
			yield* readWith(notes, [], 'interface')
			yield* notes.fail(FIRST, {failure: 'Transient', issue: 'Late'}, pending.text)
			assert.strictEqual((yield* notes.get(FIRST)).status, 'ready')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves no picture on disk for an upload or a read that could not be saved',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const sql = yield* SqlClient.SqlClient
			const photo = notes.captureFile({body: Stream.make(new Uint8Array([1])), id: FIRST, type: 'image/jpeg'})
			const refuse = sql`CREATE TRIGGER refuse BEFORE INSERT ON note_pictures BEGIN SELECT RAISE(ABORT, 'full'); END`
			yield* refuse
			yield* Effect.flip(photo)
			assert.deepStrictEqual(yield* folders, [])
			yield* sql`DROP TRIGGER refuse`
			assert.isTrue((yield* photo).inserted)
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/post'}))
			yield* readWith(notes, [new Uint8Array([2])], 'interface', {id: SECOND})
			const kept = yield* folders
			assert.strictEqual(kept.length, 2)
			yield* refuse
			yield* Effect.flip(readWith(notes, [new Uint8Array([3])], 'interface', {id: SECOND}))
			assert.deepStrictEqual(yield* folders, kept)
			assert.deepStrictEqual((yield* notes.picture(SECOND, 0)).image.bytes, new Uint8Array([2]))
			yield* sql`DROP TRIGGER refuse`
			yield* readWith(notes, [new Uint8Array([3])], 'interface', {id: SECOND})
			assert.strictEqual((yield* folders).length, 2)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'adds a read’s pictures to those shown while it ran, and leaves none of a read its note outgrew',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const [first, second] = [new Uint8Array([1]), new Uint8Array([2])]
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			const note = yield* notes.get(FIRST)
			yield* notes.illustrate(note, [Image.make({bytes: first, type: 'image/png'})])
			const shown = yield* folders
			yield* notes.capture(Capture.make({id: SECOND, text: 'Mind the end https://example.com/post'}))
			yield* readWith(notes, [first, second], 'interface', {text: note.text})
			assert.deepStrictEqual(yield* filesOfFolder, ['0'])
			yield* readWith(notes, [first, second], 'interface')
			assert.deepStrictEqual(yield* folders, shown)
			assert.deepStrictEqual(yield* filesOfFolder, ['0', '1'])
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'keeps the one copy of a shared photo untouched, however often it is read',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const jpeg = new Uint8Array([0xff, 0xd8, 9, 0xff, 0xd9])
			yield* notes.captureFile({body: Stream.make(jpeg), id: FIRST, type: 'image/jpeg'})
			const kept = yield* folders
			for (const other of [1, 2]) {
				yield* readWith(notes, [new Uint8Array([other])], 'interface')
				assert.deepStrictEqual(yield* folders, kept)
				assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, jpeg)
			}
			assert.strictEqual((yield* notes.get(FIRST)).status, 'ready')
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
		'keeps each comment once as written',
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
			assert.deepStrictEqual(yield* found(''), [FIRST])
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
		'schedules another read for a passing failure and none for a permanent one',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/huge'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://example.com/offline'}))
			yield* notes.fail(FIRST, {failure: 'Permanent', issue: 'Too large'}, (yield* notes.get(FIRST)).text)
			yield* notes.fail(SECOND, {failure: 'Transient', issue: 'Offline'}, (yield* notes.get(SECOND)).text)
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
		'starts with a damaged note without letting go of any saved picture',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const sql = yield* SqliteClient.SqliteClient
			const bytes = new Uint8Array([9])
			yield* notes.captureFile({body: Stream.make(bytes), id: SECOND, type: 'image/jpeg'})
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/post'}))
			yield* readWith(notes, [bytes, bytes], 'interface')
			const kept = yield* folders
			// One picture that lost its folder, then a note whose id cannot be read.
			for (const damage of [
				sql`UPDATE note_pictures SET folder = NULL WHERE position = 0 AND noteId = ${FIRST}`,
				sql`INSERT INTO notes (id, createdAt, source, status, title, summary, text) VALUES ('damaged', 0, 'Note', 'ready', '', '', '')`
			]) {
				yield* damage
				yield* pipe(Notes.layer(yield* Directory), Layer.fresh, Layer.build)
				assert.deepStrictEqual(yield* folders, kept)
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
					Option.isSome(yield* notes.findNote(FIRST)),
					Option.isSome(yield* Effect.option(notes.picture(FIRST, 0)))
				]
			})
			assert.deepStrictEqual(yield* seen(), [[FIRST], [FIRST], true, true])
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(yield* seen(), [[], [], false, false])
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
			const jpeg = new Uint8Array([0xff, 0xd8, 9, 0xff, 0xd9])
			yield* notes.captureFile({body: Stream.make(jpeg), id: FIRST, type: 'image/jpeg'})
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).image.bytes, jpeg)
			yield* readWith(notes, [jpeg], 'interface')
			assert.strictEqual((yield* folders).length, 1)
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(yield* folders, [])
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
			// A share deleted on the phone while it was being sent.
			yield* notes.remove(THIRD)
			const sent = yield* Effect.flip(notes.capture(Capture.make({id: THIRD, text: 'A thought'})))
			assert.deepStrictEqual(sent.reason, Option.some('Removed'))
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
				yield* notes.fail(id, {failure: 'Transient', issue: 'The post is gone.'}, (yield* notes.get(id)).text)
			})
			// The read again that a passing failure schedules.
			const readAgain = Effect.fnUntraced(function* (id: NoteId) {
				yield* notes.retry(id, {counted: true})
			})
			// The other note has everything a change could take from it: a picture, a tag and a failure read again once.
			yield* notes.capture(Capture.make({id: SECOND, text: 'Lentils with cumin'}))
			yield* readWith(notes, [new Uint8Array([2])], 'growth', {id: SECOND})
			yield* failed(SECOND)
			yield* readAgain(SECOND)
			yield* failed(SECOND)
			const other = Effect.all([notes.get(SECOND), notes.picture(SECOND, 0), found('#growth')], {concurrency: 1})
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

it.layer(notesLayer)(test =>
	test.effect(
		'joins a new note to the one whose post its short link leads to, with its words, and every link to it finds that one from then on',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://vm.tiktok.com/ZNaaa/'}))
			assert.isTrue(yield* notes.settle(FIRST, `${TIKTOK}?_r=1`))
			yield* readWith(notes, [new Uint8Array([1])], 'interface')
			const second = Capture.make({id: SECOND, text: 'Mind the end https://vm.tiktok.com/ZNbbb/'})
			assert.deepStrictEqual(yield* notes.capture(second), {changed: true, id: SECOND})
			// What an earlier try of its read showed.
			yield* notes.illustrate(yield* notes.get(SECOND), [Image.make({bytes: new Uint8Array([2]), type: 'image/png'})])
			// A resend of it under a third id.
			yield* notes.capture(Capture.make({id: THIRD, text: 'https://vm.tiktok.com/ZNbbb/'}))
			assert.isFalse(yield* notes.settle(SECOND, `${TIKTOK}?_r=2`))
			assert.deepStrictEqual(yield* found(''), [FIRST])
			assert.lengthOf(yield* folders, 1)
			const kept = yield* notes.get(FIRST)
			assert.deepStrictEqual([kept.status, kept.text], ['ready', 'https://vm.tiktok.com/ZNaaa/\nMind the end'])
			assert.deepStrictEqual(kept.openUrl, Option.some('https://vm.tiktok.com/ZNaaa/'))
			for (const id of [SECOND, THIRD]) {
				assert.deepStrictEqual(Option.map(yield* notes.follow(id), Struct.get('id')), Option.some(FIRST))
				assert.strictEqual((yield* notes.capture(Capture.make({id, text: second.text}))).id, FIRST)
			}
			for (const text of ['https://vm.tiktok.com/ZNaaa/', 'https://vm.tiktok.com/ZNbbb/', TIKTOK]) {
				assert.deepStrictEqual(Option.map(yield* notes.named(text), Struct.get('id')), Option.some(FIRST))
			}
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(yield* notes.named(TIKTOK), Option.none())
			assert.deepStrictEqual((yield* Effect.flip(notes.capture(second))).reason, Option.some('Removed'))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'never takes away a note read before, nor joins two whose links lead to no post',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://vm.tiktok.com/ZNaaa/'}))
			yield* readWith(notes, [], 'interface')
			yield* notes.capture(Capture.make({id: SECOND, text: TIKTOK}))
			assert.isTrue(yield* notes.settle(FIRST, TIKTOK))
			yield* notes.capture(Capture.make({id: THIRD, text: 'https://vm.tiktok.com/ZNccc/'}))
			for (const id of [FIRST, THIRD]) assert.isTrue(yield* notes.settle(id, 'https://www.tiktok.com/?_r=1'))
			assert.strictEqual((yield* found('')).length, 3)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'opens new notes of one post, joined to whichever was read first, at the address shared first',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://vm.tiktok.com/ZNaaa/'}))
			yield* TestClock.adjust(Duration.millis(1))
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://vm.tiktok.com/ZNbbb/'}))
			yield* TestClock.adjust(Duration.millis(1))
			yield* notes.capture(Capture.make({id: THIRD, text: 'https://vm.tiktok.com/ZNccc/'}))
			assert.isTrue(yield* notes.settle(THIRD, TIKTOK))
			for (const id of [FIRST, SECOND]) assert.isFalse(yield* notes.settle(id, TIKTOK))
			assert.deepStrictEqual(yield* found(''), [THIRD])
			assert.deepStrictEqual((yield* notes.get(THIRD)).openUrl, Option.some('https://vm.tiktok.com/ZNaaa/'))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'does not take what a short link led to before for the post it leads to now',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://example.com/two'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://bit.ly/a'}))
			assert.isTrue(yield* notes.settle(SECOND, 'https://example.com/one'))
			assert.isTrue(yield* notes.settle(SECOND, 'https://example.com/three'))
			assert.deepStrictEqual(yield* notes.named('https://example.com/one'), Option.none())
			assert.isFalse(yield* notes.settle(SECOND, 'https://example.com/two'))
			assert.deepStrictEqual(yield* notes.named('https://example.com/three'), Option.none())
			assert.deepStrictEqual(Option.map(yield* notes.named('https://bit.ly/a'), Struct.get('id')), Option.some(FIRST))
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'keeps two notes of one post saved before it had one name, and finds the other once the first is deleted',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const sql = yield* SqlClient.SqlClient
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://vm.tiktok.com/ZNaaa/'}))
			yield* TestClock.adjust(Duration.millis(1))
			yield* notes.capture(Capture.make({id: SECOND, text: TIKTOK}))
			// As the migration leaves a note that was still failing.
			yield* sql`UPDATE notes SET standsAlone = 1`
			assert.isTrue(yield* notes.settle(FIRST, TIKTOK))
			assert.strictEqual((yield* found('')).length, 2)
			assert.deepStrictEqual(Option.map(yield* notes.named(TIKTOK), Struct.get('id')), Option.some(FIRST))
			yield* notes.remove(FIRST)
			const again = yield* notes.capture(Capture.make({id: THIRD, text: `${TIKTOK}?_r=1`}))
			assert.deepStrictEqual(again, {changed: false, id: SECOND})
		})
	)
)

it.layer(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer))(test =>
	test.effect(
		'finds the notes saved before by any link to them, also by the post a short link led to',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* migrations['0038_baseline']
			const old = {createdAt: 0, source: 'TikTok', status: 'ready', summary: '', title: ''}
			const words = {id: THIRD, identity: 'text:Plain words', text: 'Plain words'}
			const short = 'https://vm.tiktok.com/ZNaaa/'
			const post = {document: `> ZNaaa\n\n# Lena on TikTok\n\nLena · Co · ${TIKTOK}\n\nWords`, text: short, url: short}
			yield* sql`INSERT INTO notes ${sql.insert({...old, ...post, id: FIRST, identity: `link:${short}`})}`
			// One whose address already is the post its link led to.
			const led = {text: 'https://vm.tiktok.com/ZNddd/', url: 'https://www.tiktok.com/@lena/video/7312'}
			yield* sql`INSERT INTO notes ${sql.insert({...old, ...led, id: FIFTH, identity: 'link:led'})}`
			// The same post saved again before Stash could tell.
			yield* sql`INSERT INTO notes ${sql.insert({...old, id: SECOND, identity: 'link:old', text: `${TIKTOK}?_r=1`, url: TIKTOK})}`
			yield* sql`INSERT INTO notes ${sql.insert({...old, ...words})}`
			// Its address lost the dot that ended its query.
			const search = {text: 'https://example.org/?q=a.', url: 'https://example.org/?q=a'}
			yield* sql`INSERT INTO notes ${sql.insert({...old, ...search, id: FOURTH, identity: 'link:search'})}`
			yield* migrations['0039_identities']
			assert.deepStrictEqual(
				yield* sql`SELECT identity, noteId FROM note_identities ORDER BY identity, noteId`.values,
				[
					['link:example.org?q=a.', FOURTH],
					['link:vm.tiktok.com/ZNaaa', FIRST],
					['link:vm.tiktok.com/ZNddd', FIFTH],
					['post:tiktok.com:7311', FIRST],
					['post:tiktok.com:7311', SECOND],
					['post:tiktok.com:7312', FIFTH],
					['text:Plain words', THIRD]
				]
			)
			assert.lengthOf(yield* sql`SELECT id FROM notes WHERE standsAlone`, 5)
		})
	)
)
