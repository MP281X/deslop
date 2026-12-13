import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Fiber, FileSystem, Layer, Option, Stream, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {balanceTags} from './rebalance.ts'

import {Listing} from '#listing/server.ts'
import {Capture, NoteId, Organization, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Organizer} from '#tags/server.ts'

const USER = UserId.make('github:1')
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
	yield* notes.capture(USER, Capture.make({id, text: `Article ${number}`}))
	yield* notes.read(id, {
		author: Option.none(),
		document: 'Article',
		organization: Organization.make({
			definitions: [],
			lessons: [],
			summary: '',
			tags: [TagName.make(tag)],
			title: 'Article'
		}),
		pictures: [],
		version: yield* notes.revision(id)
	})
})

const count = Effect.fnUntraced(function* (query: string) {
	return (yield* (yield* Listing).list({cursor: Option.none(), limit: 1, query})).total
})

it.layer(fixture)(test =>
	test.effect(
		'publishes the split to a live search and folds a small tag into its searchable destination',
		Effect.fnUntraced(function* () {
			for (const number of Array.range(1, 61)) yield* file(number, 'hardware')
			const watching = yield* Deferred.make<void>()
			const changed = yield* (yield* Listing).search('hardware').pipe(
				Stream.tap(() => Deferred.succeed(watching, undefined)),
				Stream.drop(1),
				Stream.runHead,
				Effect.flatMap(Effect.fromOption),
				Effect.forkChild
			)
			yield* Deferred.await(watching)
			const organizer = yield* Layer.build(
				Layer.mock(Organizer, {
					fold: () => Effect.succeed('laptops'),
					split: (_user, input) =>
						Effect.succeed({
							tags: [
								{
									definition: 'Portable',
									name: 'laptops',
									notes: pipe(input.notes, Array.take(30), Array.map(Struct.get('id')))
								},
								{
									definition: 'Stationary',
									name: 'desktops',
									notes: pipe(input.notes, Array.drop(30), Array.map(Struct.get('id')))
								}
							]
						})
				})
			)
			yield* Effect.provideContext(balanceTags(USER), organizer)
			assert.strictEqual((yield* Fiber.join(changed)).removed.length, 61)
			assert.strictEqual(yield* count('laptops'), 30)
			assert.strictEqual(yield* count('#desktops'), 31)
			yield* file(62, 'notebooks')
			yield* TestClock.adjust('15 days')
			yield* Effect.provideContext(balanceTags(USER), organizer)
			assert.strictEqual(yield* count('notebooks'), 0)
			assert.strictEqual(yield* count('laptops'), 31)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'leaves a tag alone when a post joined it while the organizer was choosing',
		Effect.fnUntraced(function* () {
			for (const number of Array.range(1, 5)) yield* file(number, 'laptops')
			yield* file(6, 'notebooks')
			yield* TestClock.adjust('15 days')
			const answer = yield* Deferred.make<string>()
			const started = yield* Deferred.make<void>()
			const pending = yield* balanceTags(USER).pipe(
				Effect.provideContext(
					yield* Layer.build(
						Layer.mock(Organizer, {
							fold: () => Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(answer))
						})
					)
				),
				Effect.forkChild
			)
			yield* Deferred.await(started)
			yield* file(7, 'notebooks')
			yield* Deferred.succeed(answer, 'laptops')
			yield* Fiber.join(pending)
			assert.strictEqual(yield* count('#notebooks'), 2)
			assert.strictEqual(yield* count('notebooks'), 2)
		})
	)
)
