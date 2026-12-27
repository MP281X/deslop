import {NodeServices} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, FileSystem, Function, Layer, Option, String, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {Pages} from './server.ts'

import {Capture, Lesson, NoteId, NotesError, Organization, TagName} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Organizer} from '#tags/server.ts'

const FIRST = NoteId.make('00000000-0000-4000-8000-000000000001')
const SECOND = NoteId.make('00000000-0000-4000-8000-000000000002')
const THIRD = NoteId.make('00000000-0000-4000-8000-000000000003')
const FOURTH = NoteId.make('00000000-0000-4000-8000-000000000004')
const FIFTH = NoteId.make('00000000-0000-4000-8000-000000000005')
const TAG = TagName.make('interface')
// The tag whose page the organizer always fails to order, written before the others.
const BROKEN = TagName.make('ai')
const ADDED = TagName.make('cooking')
const OTHER = TagName.make('growth')

const fixture = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			const organizer = Layer.mock(Organizer, {
				order: input =>
					input.tag.name === BROKEN
						? Effect.fail(NotesError.make({message: 'The answer did not fit.'}))
						: Effect.succeed([{heading: 'Grids', rules: [1]}]),
				widen: input =>
					Effect.succeedSome({
						definition: 'Recipes.',
						name: ADDED,
						notes: Array.map(input.notes, Struct.get('id')),
						symbol: 'fork.knife' as const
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

const read = Effect.fnUntraced(function* (id: NoteId, tags: readonly TagName[] = [TAG]) {
	const notes = yield* Notes
	yield* notes.capture(Capture.make({id, text: `Post ${id}`}))
	yield* notes.read(id, {
		author: Option.none(),
		document: 'A post',
		organization: Organization.make({
			lessons: [Lesson.make({heading: 'Grid', rule: 'Align to a grid'})],
			note: '',
			summary: '',
			tags,
			title: 'Post'
		}),
		pictures: [],
		text: (yield* notes.get(id)).text
	})
	yield* (yield* Pages).touched
})

function remove(id: NoteId) {
	return Effect.flatMap(Notes, notes => notes.remove(id))
}

// The tag's page as an agent reads it once the pass after the last signal has written what the check expects, or why it has none.
const pageWhere = Effect.fnUntraced(function* (check: (page: string) => boolean, tag: TagName = TAG) {
	for (const _ of Array.range(1, 20)) {
		yield* TestClock.adjust('1 minute')
		const page = yield* Effect.match((yield* Pages).markdown(tag), {
			onFailure: Struct.get('message'),
			onSuccess: Function.identity
		})
		if (check(page)) return page
	}
	return yield* Effect.die('The page never reached the expected rules')
})

it.layer(fixture)(test =>
	test.effect(
		'puts what a note teaches on its page, cites every note that taught it, and hides deleted ones',
		Effect.fnUntraced(function* () {
			yield* read(FIRST)
			assert.isTrue(
				String.includes(yield* (yield* Pages).markdown(TAG), `## Latest\n- Align to a grid (Post [${FIRST}])`)
			)
			yield* pageWhere(String.includes(`## Grids\n- Align to a grid (Post [${FIRST}])`))
			yield* read(SECOND)
			yield* pageWhere(String.includes(`- Align to a grid (Post [${FIRST}]; Post [${SECOND}])`))
			// Read again, it goes to the page of the tag it is under now.
			yield* read(SECOND, [OTHER])
			yield* pageWhere(String.includes(`- Align to a grid (Post [${FIRST}])`))
			yield* pageWhere(String.includes(`- Align to a grid (Post [${SECOND}])`), OTHER)
			yield* read(SECOND)
			yield* pageWhere(String.includes(`; Post [${SECOND}])`))
			yield* remove(SECOND)
			yield* pageWhere(String.includes(`- Align to a grid (Post [${FIRST}])`))
			yield* remove(FIRST)
			yield* pageWhere(String.includes('No rules yet.'))
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'keeps the rules of a page the AI could not order, and writes the others',
		Effect.fnUntraced(function* () {
			yield* read(FIRST, [BROKEN])
			yield* read(SECOND)
			yield* pageWhere(String.includes('## Grids'))
			yield* pageWhere(String.includes(`- Align to a grid (Post [${FIRST}])`), BROKEN)
		})
	)
)

it.layer(fixture)(test =>
	test.effect(
		'adds a tag only once five notes under none share it',
		Effect.fnUntraced(function* () {
			yield* Effect.forEach([FIRST, SECOND, THIRD, FOURTH], id => read(id, []), {concurrency: 1})
			yield* pageWhere(String.startsWith('No tag'), ADDED)
			yield* read(FIFTH, [])
			const page = yield* pageWhere(String.includes('## Grids'), ADDED)
			assert.isTrue(Array.every([FIRST, SECOND, THIRD, FOURTH, FIFTH], id => String.includes(page, id)))
		})
	)
)
