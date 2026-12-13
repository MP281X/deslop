import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, FileSystem, Layer, Option, String, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {UserId} from '@deslop/runtime/shared/auth'

import {NoteChange, NoteId, NotesError, TagName} from './contract.ts'
import {Runs} from './runs.ts'
import {Notes} from './server.ts'

import {Listing} from '#listing/server.ts'

const USER = UserId.make('github:1')
const FIRST = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const SECOND = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02')
const THIRD = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c03')

// The notes and their listing on a fresh database and folder; no worker reads them.
const notesLayer = Layer.provide(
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

const found = Effect.fnUntraced(function* (query: string) {
	return Array.map((yield* (yield* Listing).list({cursor: Option.none(), limit: 10, query})).items, Struct.get('id'))
})

// A note read whole with these pictures, filed under the tag.
const readWith = Effect.fnUntraced(function* (notes: Notes['Service'], pictures: readonly Uint8Array[], tag: string) {
	yield* notes.read(FIRST, {
		author: Option.none(),
		document: 'A post',
		organization: {definitions: [], lessons: [], summary: 'Summary', tags: [TagName.make(tag)], title: 'Title'},
		pictures: Array.map(pictures, bytes => ({bytes, type: 'image/png' as const})),
		readAt: yield* DateTime.now,
		version: yield* notes.revision(FIRST)
	})
})

it.layer(notesLayer)(test =>
	test.effect(
		'matches Unicode word prefixes in any case',
		Effect.fnUntraced(function* () {
			yield* (yield* Notes).capture(USER, {id: FIRST, text: 'Über den Wolken'})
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
			yield* notes.capture(USER, {id: FIRST, text: 'Lentils with cumin'})
			yield* notes.capture(USER, {id: SECOND, text: 'Cumin history'})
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
			yield* notes.capture(USER, {id: FIRST, text: '東京都の図書館 ガラス'})
			yield* notes.capture(USER, {id: SECOND, text: 'Templates in C++'})
			yield* notes.capture(USER, {id: THIRD, text: 'Pointers in C'})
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
			yield* notes.capture(USER, {id: FIRST, text: 'https://example.com/gear first'})
			const share = {id: SECOND, text: 'https://example.com/gear?utm_source=review second'}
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
			yield* notes.capture(USER, {id: FIRST, text: 'https://example.com/gone'})
			yield* notes.capture(USER, {id: SECOND, text: 'https://example.com/waiting'})
			yield* notes.persist(
				FIRST,
				NoteChange.cases.fail.make({issue: 'The post is gone.'}),
				yield* notes.revision(FIRST)
			)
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
			yield* notes.capture(USER, {id: FIRST, text: 'https://example.com/post'})
			yield* readWith(notes, [new Uint8Array([1]), new Uint8Array([2])], 'interface')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 1)).bytes, new Uint8Array([2]))
			yield* readWith(notes, [new Uint8Array([3])], 'color')
			assert.deepStrictEqual((yield* notes.picture(FIRST, 0)).bytes, new Uint8Array([3]))
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 1)), NotesError)
			assert.deepStrictEqual(Array.map(yield* notes.tagEntries(), Struct.get('name')), ['color'])
			assert.strictEqual((yield* notes.get(FIRST)).status, 'ready')
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'keeps the first thumbnail when the document later loses its picture',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, {id: FIRST, text: 'https://example.com/post'})
			yield* readWith(notes, [new Uint8Array([5])], 'interface')
			const cover = yield* Effect.fromOption((yield* notes.get(FIRST)).coverRevision)
			yield* readWith(notes, [], 'interface')
			assert.deepStrictEqual((yield* notes.image(FIRST, cover)).bytes, new Uint8Array([5]))
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 0)), NotesError)
		})
	)
)

it.layer(notesLayer)(test =>
	test.effect(
		'leaves a newer share pending when the previous read answers or fails',
		Effect.fnUntraced(function* () {
			const notes = yield* Notes
			yield* notes.capture(USER, {id: FIRST, text: 'https://example.com/post'})
			const version = yield* notes.revision(FIRST)
			yield* notes.capture(USER, {id: SECOND, text: 'https://example.com/post added'})
			yield* notes.read(FIRST, {
				author: Option.none(),
				document: 'Stale',
				organization: {definitions: [], lessons: [], summary: '', tags: [TagName.make('interface')], title: 'Old'},
				pictures: [{bytes: new Uint8Array([8]), type: 'image/png'}],
				readAt: yield* DateTime.now,
				version
			})
			yield* notes.persist(FIRST, NoteChange.cases.fail.make({issue: 'Stale'}), version)
			const pending = yield* notes.get(FIRST)
			assert.deepStrictEqual(
				[pending.status, pending.document, pending.coverRevision],
				['organizing', Option.none(), Option.none()]
			)
			assert.deepStrictEqual(yield* found('added'), [FIRST])
			assert.instanceOf(yield* Effect.flip(notes.picture(FIRST, 0)), NotesError)
		})
	)
)
