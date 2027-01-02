import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	Option,
	Queue,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {Listing} from './server.ts'
import {stashWidget} from './widget.ts'

import {Capture, NoteId} from '#notes/contract.ts'
import type {NoteTile, NotesError, NotesEvent} from '#notes/contract.ts'
import {indexNotes} from '#notes/indexing.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'

const FIRST = NoteId.make('11111111-1111-4111-8111-111111111111')
const SECOND = NoteId.make('22222222-2222-4222-8222-222222222222')
const THIRD = NoteId.make('33333333-3333-4333-8333-333333333333')

const saves = Array.flatMap(
	['Lisbon', 'Vienna', 'London', 'Naples', 'Madrid', 'Prague', 'Berlin', 'Dublin', 'Zurich', 'Athens'],
	place =>
		Array.map(
			[
				{author: 'Wayfinder', detail: 'timetable', subject: 'tram'},
				{author: 'Daybreak', detail: 'sourdough', subject: 'bakery'},
				{author: 'Footprint', detail: 'exhibition', subject: 'museum'},
				{author: 'Wanderer', detail: 'reservation', subject: 'hotel'},
				{author: 'Sketchbook', detail: 'landscape', subject: 'garden'},
				{author: 'Skyline', detail: 'boarding', subject: 'airport'}
			],
			topic => ({...topic, place})
		)
)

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

function tiles(event: NotesEvent) {
	return Option.match(event.list, {onNone: Array.empty<NoteTile>, onSome: Struct.get('notes')})
}

// The events of a stream up to the first that carries the note, once the stream has said what it starts from.
const until = Effect.fnUntraced(function* (stream: Stream.Stream<NotesEvent, NotesError>, id: NoteId) {
	const watching = yield* Deferred.make<void>()
	const seen = yield* stream.pipe(
		Stream.tap(() => Deferred.succeed(watching, undefined)),
		Stream.takeUntil(event => Array.some(tiles(event), item => item.id === id)),
		Stream.runCollect,
		Effect.forkChild
	)
	yield* Deferred.await(watching)
	return seen
})

// What a reader that holds this list hears first.
const opened = Effect.fnUntraced(function* (held: Option.Option<string>) {
	return yield* (yield* Listing).events(held).pipe(Stream.runHead, Effect.flatMap(Effect.fromOption))
})

it.layer(fixture, {excludeTestServices: true})(test =>
	test.effect(
		'starts the list from every note, then sends each new one as it commits',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(Capture.make({id: FIRST, text: 'Grid layouts'}))
			const events = yield* until(listing.events(Option.none()), SECOND)
			yield* notes.capture(Capture.make({id: SECOND, text: 'Colour pairs'}))
			const heard = yield* Fiber.join(events)
			assert.deepStrictEqual(
				Array.map(heard, event => Array.map(tiles(event), Struct.get('id'))),
				[[FIRST], [SECOND, FIRST]]
			)
		})
	)
)

it.layer(fixture, {excludeTestServices: true})(test =>
	test.effect(
		'sends a reader that opens again nothing while its list stands, and the list once it changed',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'Grid layouts'}))
			const held = Option.some((yield* opened(Option.none())).revision)
			assert.deepStrictEqual((yield* opened(held)).list, Option.none())
			yield* notes.remove(FIRST)
			assert.deepStrictEqual(Option.getOrThrow((yield* opened(held)).list).notes, [])
		})
	)
)

it.layer(fixture, {excludeTestServices: true})(test =>
	test.effect(
		'sends every later list, also one that went back to what its reader opened with',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(Capture.make({id: FIRST, text: 'Grid layouts'}))
			const held = Option.some((yield* opened(Option.none())).revision)
			const heard = yield* Queue.unbounded<NotesEvent>()
			yield* (yield* Listing).events(held).pipe(
				Stream.runForEach(event => Queue.offer(heard, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual((yield* Queue.take(heard)).list, Option.none())
			yield* notes.capture(Capture.make({id: SECOND, text: 'Colour pairs'}))
			assert.deepStrictEqual(Array.map(tiles(yield* Queue.take(heard)), Struct.get('id')), [SECOND, FIRST])
			yield* notes.remove(SECOND)
			assert.deepStrictEqual(Array.map(tiles(yield* Queue.take(heard)), Struct.get('id')), [FIRST])
			// A change that leaves the list as it was, such as a retry that failed again at once.
			yield* (yield* Reactivity.Reactivity).invalidate(['notes'])
			assert.deepStrictEqual(Array.map(tiles(yield* Queue.take(heard)), Struct.get('id')), [FIRST])
		})
	)
)

it.layer(fixture, {excludeTestServices: true})(test =>
	test.effect(
		'lists and pages every other note when one row cannot be read',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			const sql = yield* SqliteClient.SqliteClient
			yield* notes.capture(Capture.make({id: FIRST, text: 'Grid layouts'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'Colour pairs'}))
			yield* notes.capture(Capture.make({id: THIRD, text: 'Bento grids'}))
			yield* sql`UPDATE notes SET status = 'unheard of', createdAt = 2 WHERE id = ${SECOND}`
			yield* sql`UPDATE notes SET createdAt = 1 WHERE id = ${FIRST}`
			yield* sql`UPDATE notes SET createdAt = 0 WHERE id = ${THIRD}`
			const listed = yield* opened(Option.none())
			assert.deepStrictEqual(Array.map(tiles(listed), Struct.get('id')), [FIRST, THIRD])
			const page = yield* listing.list({limit: 2, offset: 0, query: '', status: Option.none()})
			assert.deepStrictEqual(Array.map(page.items, Struct.get('id')), [FIRST])
			const rest = yield* listing.list({
				limit: 2,
				offset: Option.getOrThrow(page.next),
				query: '',
				status: Option.none()
			})
			assert.deepStrictEqual(Array.map(rest.items, Struct.get('id')), [THIRD])
			// An id that cannot be read hides no other note either.
			yield* sql`DELETE FROM note_identities WHERE noteId = ${SECOND}`
			yield* sql`UPDATE notes SET id = 'damaged' WHERE id = ${SECOND}`
			const all = yield* listing.list({limit: 3, offset: 0, query: '', status: Option.none()})
			assert.deepStrictEqual(Array.map(all.items, Struct.get('id')), [FIRST, THIRD])
		})
	)
)

it.layer(fixture, {excludeTestServices: true})(test =>
	test.effect(
		'lists what is stuck, alone or among the notes a query matches',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			const sql = yield* SqliteClient.SqliteClient
			yield* notes.capture(Capture.make({id: FIRST, text: 'Grid layouts'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'Colour pairs'}))
			yield* notes.capture(Capture.make({id: THIRD, text: 'Bento grids'}))
			yield* sql`UPDATE notes SET status = 'failed' WHERE id <> ${THIRD}`
			const stuck = Effect.fnUntraced(function* (query: string) {
				const page = yield* listing.list({limit: 10, offset: 0, query, status: Option.some('failed')})
				return [page.total, pipe(page.items, Array.map(Struct.get('id')), Array.sort(String.Order))]
			})
			assert.deepStrictEqual(yield* stuck(''), [2, [FIRST, SECOND]])
			assert.deepStrictEqual(yield* stuck('grid'), [1, [FIRST]])
		})
	)
)

it.layer(fixture, {excludeTestServices: true})(test =>
	test.effect(
		'finds by from: the notes whose link comes from that site or kind',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			const listing = yield* Listing
			yield* notes.capture(Capture.make({id: FIRST, text: 'https://www.youtube.com/watch?v=abc'}))
			yield* notes.capture(Capture.make({id: SECOND, text: 'https://twitter.com/lena/status/1'}))
			yield* notes.capture(Capture.make({id: THIRD, text: 'https://docs.example.com/grids'}))
			const found = Effect.fnUntraced(function* (query: string) {
				return Array.map(
					(yield* listing.list({limit: 10, offset: 0, query, status: Option.none()})).items,
					Struct.get('id')
				)
			})
			assert.deepStrictEqual(yield* found('from:youtube'), [FIRST])
			assert.deepStrictEqual(yield* found('from:x'), [SECOND])
			assert.deepStrictEqual(yield* found('from:example.com'), [THIRD])
			assert.deepStrictEqual(yield* found('from:website'), [THIRD])
			assert.deepStrictEqual(yield* found('from:tube'), [])
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'counts all saves and picks pictures independently of their age',
		Effect.fnUntraced(function* () {
			const sql = yield* SqliteClient.SqliteClient
			const listing = yield* Listing
			assert.strictEqual(stashWidget(yield* listing.widget).spoken, 'No saves')
			yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 80)
			INSERT INTO notes (id, createdAt, source, status, title, summary, retryAt)
			SELECT printf('00000000-0000-4000-8000-%012d', i), ${DateTime.toEpochMillis(yield* DateTime.now)} - i, 'Note', 'failed',
				'Saved', '', iif(i <= 60, 1, NULL) FROM n`
			const all = yield* listing.widget
			assert.deepStrictEqual(all, {fresh: 80, items: [], stuck: 20, total: 80})
			assert.strictEqual(stashWidget(all).spoken, 'No pictures')
			yield* sql`INSERT INTO note_pictures (noteId, position, type) SELECT id, 0, 'image/jpeg' FROM notes ORDER BY createdAt LIMIT 1`
			assert.deepStrictEqual(Array.map((yield* listing.widget).items, Struct.get('id')), [
				'00000000-0000-4000-8000-000000000080'
			])
		})
	)
)

// A word alone always has at least six plausible answers. Cross two independently varied clues,
// then change how one is remembered, without using the ranker to decide the intended result.
it.layer(fixture)(test =>
	test.effect(
		'finds the intended save across 600 ways of remembering overlapping posts',
		Effect.fnUntraced(function* () {
			const sql = yield* SqliteClient.SqliteClient
			const listing = yield* Listing
			for (const save of Array.map(saves, (entry, index) => ({...entry, index}))) {
				const id = NoteId.make(`00000000-0000-4000-8000-${String.padStart(`${save.index}`, 12, '0')}`)
				yield* sql`INSERT INTO notes (id, createdAt, source, status, title, summary, author, document)
					VALUES (${id}, ${save.index}, 'Note', 'ready', ${`${save.place} ${save.subject} guide`}, ${save.detail}, ${save.author},
					${`A weekend in ${save.place}: ${save.detail} information for visitors.`})`
			}
			yield* indexNotes(sql, sql`1`)
			for (const save of saves) {
				for (const query of [
					`${save.place} ${save.subject}`,
					`${save.subject} ${save.place}`,
					`${save.place} ${String.slice(save.detail, 0, 3)}`,
					`${save.place} ${String.slice(save.detail, 1)}`,
					`${save.place} ${save.detail}s`,
					`${save.author} ${save.place}`,
					`${save.place} ${save.detail} visitors`,
					`${save.detail} ${save.place}`,
					`guida ${save.place} ${save.subject}`,
					`${save.place} bicycle ${save.subject}`
				]) {
					const page = yield* listing.list({limit: 1, offset: 0, query, status: Option.none()})
					assert.strictEqual(page.items[0]?.title, `${save.place} ${save.subject} guide`, query)
				}
			}
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'keeps the subject ahead of question words and finds the original spelling even after a new capture',
		Effect.fnUntraced(function* () {
			const listing = yield* Listing
			const notes = yield* Notes
			const title = 'Nine quiet habits of people who finish large projects early despite serious challenges'
			yield* notes.capture(
				Capture.make({
					id: FIRST,
					text: `${title}. Sourdough, gradient, organization, accessibility, glaciers, tiramisù.`
				})
			)
			yield* notes.capture(Capture.make({id: SECOND, text: 'The best way to learn how to do a large project'}))
			const found = Effect.fnUntraced(function* (query: string) {
				return Array.map(
					(yield* listing.list({limit: 5, offset: 0, query, status: Option.none()})).items,
					Struct.get('id')
				)
			})
			for (const query of [
				title,
				'how to do sourdough',
				'gradeint',
				'gradeints',
				'organiz',
				'accessib',
				'glaceir',
				'tiramsu'
			]) {
				assert.strictEqual((yield* found(query))[0], FIRST, query)
			}
			yield* notes.capture(Capture.make({id: THIRD, text: 'Gradeint'}))
			assert.deepStrictEqual(yield* found('gradeint'), [THIRD, FIRST])
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'prefers the remembered word to a similar title and ranks a pasted title above a transcript',
		Effect.fnUntraced(function* () {
			const sql = yield* SqliteClient.SqliteClient
			const listing = yield* Listing
			const title = 'Nine quiet habits people develop before finishing large projects early despite serious challenges'
			yield* sql`INSERT INTO notes (id, createdAt, source, status, title, summary, document) VALUES
				(${FIRST}, 1, 'Note', 'ready', ${title}, 'Components built with React. Long form design. Cart abandonment.', 'Test'),
				(${SECOND}, 2, 'Note', 'ready', 'Reach more readers. Lessons from design. Chart abandonment. Best trail shoes.', '', ${title})`
			yield* indexNotes(sql, sql`1`)
			for (const query of [
				'react',
				'form',
				'test',
				'cart',
				'form design',
				'cart abandonment',
				title,
				String.replace(title, 'quiet', 'qiuet')
			]) {
				const page = yield* listing.list({limit: 1, offset: 0, query, status: Option.none()})
				assert.strictEqual(page.items[0]?.id, FIRST, query)
			}
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'prefers a focused save over scattered mentions when one detail is wrong',
		Effect.fnUntraced(function* () {
			const sql = yield* SqliteClient.SqliteClient
			const listing = yield* Listing
			yield* sql`INSERT INTO notes (id, createdAt, source, status, title, summary, note, document) VALUES
				(${FIRST}, 1, 'Note', 'ready', 'Packing light', 'Travel with a folding bicycle on the train. Platform tickets.', '', ''),
				(${SECOND}, 2, 'Note', 'ready', 'Folding bicycle maps', 'Train schedules for commuters.', ${String.repeat('Route information. ', 500)}, 'Platform ticket prices at the airport')`
			yield* indexNotes(sql, sql`1`)
			const order = Effect.fnUntraced(function* (query: string) {
				return Array.map(
					(yield* listing.list({limit: 2, offset: 0, query, status: Option.none()})).items,
					Struct.get('id')
				)
			})
			assert.deepStrictEqual(yield* order('folding bicycle airport train'), [FIRST, SECOND])
			assert.deepStrictEqual(yield* order('bicycle'), [SECOND, FIRST])
			assert.deepStrictEqual(yield* order('folding bicycle train schedules'), [SECOND, FIRST])
			assert.deepStrictEqual(yield* order('platform ticket prices'), [SECOND, FIRST])
		})
	)
)
