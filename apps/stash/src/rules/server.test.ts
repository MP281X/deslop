import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, FileSystem, Layer, Number, Option, Ref, Stream} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {UserId} from '@deslop/runtime/shared/auth'

import {Pages} from './server.ts'

import {Capture, Lesson, NoteId, Organization, Rule, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Organizer} from '#tags/server.ts'

const USER = UserId.make('github:1')
const FIRST = NoteId.make('00000000-0000-4000-8000-000000000001')
const SECOND = NoteId.make('00000000-0000-4000-8000-000000000002')
const TAG = TagName.make('interface')

// The page the organizer answers first, then always: the same rule under another heading, citing a second note.
const LAID_OUT = [Rule.make({heading: 'Layout', notes: [FIRST], rule: 'Align to a grid'})]
const REGROUPED = [Rule.make({heading: 'Grids', notes: [FIRST, SECOND], rule: 'Align to a grid'})]

const fixture = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			const asked = yield* Ref.make(0)
			const organizer = Layer.mock(Organizer, {
				page: Effect.fnUntraced(function* () {
					return (yield* Ref.getAndUpdate(asked, Number.increment)) === 0 ? LAID_OUT : REGROUPED
				})
			})
			return Pages.layer.pipe(
				Layer.provideMerge(organizer),
				Layer.provideMerge(Notes.layer(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())),
				Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
				Layer.provide(Runs.layer)
			)
		})
	),
	NodeServices.layer
)

const read = Effect.fnUntraced(function* (id: NoteId) {
	const notes = yield* Notes
	yield* notes.capture(USER, Capture.make({id, text: `Post ${id}`}))
	yield* notes.read(id, {
		author: Option.none(),
		document: 'A post',
		organization: Organization.make({
			definitions: [],
			lessons: [Lesson.make({heading: 'Grid', rule: 'Align'})],
			summary: '',
			tags: [TAG],
			title: 'Post'
		}),
		pictures: [],
		version: yield* notes.revision(id)
	})
	yield* (yield* Pages).touched
})

// The page once the pass after the last signal has written it.
const pageAt = Effect.fnUntraced(function* (revision: number) {
	for (const _ of Array.range(1, 20)) {
		yield* TestClock.adjust('1 minute')
		const page = yield* Effect.flatMap(Stream.runHead((yield* Pages).page(TAG)), Effect.fromOption)
		if (page.revision >= revision) return page
	}
	return yield* Effect.die(`The page never reached revision ${revision}`)
})

it.layer(fixture)(test =>
	test.effect(
		'keeps a revision that only moved a heading or cited another note, and hides deleted notes and dead tags',
		Effect.fnUntraced(function* () {
			yield* read(FIRST)
			assert.deepStrictEqual((yield* pageAt(1)).rules, LAID_OUT)
			yield* read(SECOND)
			assert.deepStrictEqual((yield* pageAt(2)).rules, REGROUPED)
			const feed = yield* Effect.flatMap(Stream.runHead((yield* Pages).feed), Effect.fromOption)
			assert.deepStrictEqual(
				Array.map(feed, change => [change.revision, change.kind, change.heading]),
				[
					[2, 'changed', 'Grids'],
					[1, 'added', 'Layout']
				]
			)
			yield* (yield* Notes).remove(SECOND)
			assert.deepStrictEqual((yield* pageAt(2)).rules, [
				Rule.make({heading: 'Grids', notes: [FIRST], rule: 'Align to a grid'})
			])
			yield* (yield* Notes).remove(FIRST)
			const dead = yield* pageAt(0)
			assert.deepStrictEqual([dead.revision, dead.rules], [0, []])
			assert.deepStrictEqual(yield* Stream.runHead((yield* Pages).feed), Option.some([]))
		})
	)
)
