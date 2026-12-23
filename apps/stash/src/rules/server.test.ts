import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, FileSystem, Function, Layer, Number, Option, Ref, String, Struct} from 'effect'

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

const remove = Effect.fnUntraced(function* (id: NoteId) {
	const notes = yield* Notes
	yield* notes.remove(id, (yield* notes.get(id)).createdAt)
})

// The page as an agent reads it once the pass after the last signal has written what the check expects, or why it has none.
const pageWhere = Effect.fnUntraced(function* (check: (page: string) => boolean) {
	for (const _ of Array.range(1, 20)) {
		yield* TestClock.adjust('1 minute')
		const page = yield* Effect.match((yield* Pages).markdown(TAG), {
			onFailure: Struct.get('message'),
			onSuccess: Function.identity
		})
		if (check(page)) return page
	}
	return yield* Effect.die('The page never reached the expected rules')
})

it.layer(fixture)(test =>
	test.effect(
		'writes a page that only moved a heading or cited another note, and hides deleted notes and dead tags',
		Effect.fnUntraced(function* () {
			yield* read(FIRST)
			yield* pageWhere(String.includes('## Layout\n- Align to a grid'))
			yield* read(SECOND)
			const regrouped = yield* pageWhere(String.includes('## Grids'))
			assert.isFalse(String.includes(regrouped, '## Layout'))
			assert.isTrue(String.includes(regrouped, `[${FIRST}]; Post [${SECOND}]`))
			yield* remove(SECOND)
			const kept = yield* pageWhere(page => !String.includes(page, SECOND))
			assert.isTrue(String.includes(kept, `- Align to a grid (Post [${FIRST}])`))
			yield* remove(FIRST)
			assert.strictEqual(
				yield* pageWhere(String.startsWith('No tag')),
				'No tag has this name; search_notes lists the tags notes carry.'
			)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'writes no page while a deletion can still be undone, so what the note taught is there after Undo',
		Effect.fnUntraced(function* () {
			yield* read(FIRST)
			yield* pageWhere(String.includes('- Align to a grid'))
			yield* read(SECOND)
			yield* remove(FIRST)
			yield* TestClock.adjust('299 seconds')
			yield* (yield* Notes).restore(FIRST)
			const page = yield* pageWhere(String.includes(SECOND))
			assert.include(page, FIRST)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'takes the lessons of a note again when it comes back after its time but before the sweep',
		Effect.fnUntraced(function* () {
			const sql = yield* SqliteClient.SqliteClient
			yield* read(FIRST)
			yield* pageWhere(String.includes(FIRST))
			const before = (yield* (yield* Notes).get(FIRST)).readAt
			yield* sql`UPDATE notes SET deleteAt = 1 WHERE id = ${FIRST}`
			assert.isTrue(yield* (yield* Notes).restore(FIRST))
			const after = (yield* (yield* Notes).get(FIRST)).readAt
			assert.isTrue(DateTime.isLessThan(Option.getOrThrow(before), Option.getOrThrow(after)))
		})
	)
)
