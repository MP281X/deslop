import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, FileSystem, Layer, Option, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {balanceTags} from './rebalance.ts'

import {Listing} from '#listing/server.ts'
import {Capture, NoteId, NotesError, Organization, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Organizer} from '#tags/server.ts'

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

const file = Effect.fnUntraced(function* (number: number, tag: string) {
	const notes = yield* Notes
	const id = NoteId.make(`00000000-0000-4000-8000-${String.padStart(`${number}`, 12, '0')}`)
	yield* notes.capture(Capture.make({id, text: `Article ${number}`}))
	yield* notes.read(id, {
		author: Option.none(),
		document: 'Article',
		offered: [],
		organization: Organization.make({
			definitions: [],
			lessons: [],
			note: '',
			summary: '',
			tags: [TagName.make(tag)],
			title: 'Article'
		}),
		pictures: [],
		text: (yield* notes.get(id)).text
	})
})

const count = Effect.fnUntraced(function* (query: string) {
	return (yield* (yield* Listing).list({limit: 1, offset: 0, query, status: Option.none()})).total
})

// An organizer that splits a tag of 61 notes, the first half under this definition.
function splitting(definition: string) {
	return Layer.mock(Organizer, {
		split: input =>
			Effect.succeed({
				tags: [
					{definition, name: 'laptops', notes: pipe(input.notes, Array.take(30), Array.map(Struct.get('id')))},
					{
						definition: 'Stationary',
						name: 'desktops',
						notes: pipe(input.notes, Array.drop(30), Array.map(Struct.get('id')))
					}
				]
			})
	})
}

it.layer(fixture)(test =>
	test.effect(
		'splits a crowded tag into two searchable ones',
		Effect.fnUntraced(function* () {
			for (const number of Array.range(1, 61)) yield* file(number, 'hardware')
			// Not large, so nothing moves it.
			for (const number of Array.range(101, 105)) yield* file(number, 'cooking')
			const sql = yield* SqliteClient.SqliteClient
			for (const tag of ['cooking', 'hardware']) yield* sql`INSERT INTO pages (tag, rules) VALUES (${tag}, '[]')`
			// A split that fails leaves the tag whole, and what comes after it still runs.
			const failing = yield* Layer.build(
				Layer.mock(Organizer, {split: () => Effect.fail(NotesError.make({message: 'No answer.'}))})
			)
			yield* Effect.provideContext(balanceTags(), failing)
			assert.strictEqual(yield* count('#hardware'), 61)
			// So does one with a definition no tag can hold.
			for (const definition of ['', String.repeat('a', 241)]) {
				yield* Effect.provideContext(balanceTags(), yield* Layer.build(splitting(definition)))
				assert.strictEqual(yield* count('#hardware'), 61)
			}
			yield* Effect.provideContext(balanceTags(), yield* Layer.build(splitting('Portable')))
			assert.strictEqual(yield* count('laptops'), 30)
			assert.strictEqual(yield* count('#desktops'), 31)
			assert.strictEqual(yield* count('#cooking'), 5)
			assert.deepStrictEqual(yield* sql`SELECT tag FROM pages`.values, [['cooking']])
		})
	)
)
