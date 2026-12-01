import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError} from '@deslop/runtime/shared/auth'

import {StashRoute} from '#reads'

import {NoteDetail, NoteId, NoteItem, NotesError} from './contract.ts'
import {detailRead, notesScreen} from './screen.ts'
import type {NotesModel} from './screen.ts'

const NOW = DateTime.makeUnsafe(0)
const ID = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const MODEL: NotesModel = {
	account: AsyncResult.initial(),
	attempt: undefined,
	composing: false,
	detail: AsyncResult.initial(),
	draft: '',
	gallery: AsyncResult.initial(),
	generation: 1,
	kind: undefined,
	notes: AsyncResult.success([]),
	pending: false,
	problem: undefined,
	revision: 0,
	route: StashRoute.Home({search: {}}),
	save: undefined,
	selectedId: undefined,
	tag: undefined
}

it('keeps the previous detail while a new version waits or reports an outage', () => {
	const read = AsyncResult.success('Saved body')
	const outage = AsyncResult.fail(NotesError.make({message: 'Storage did not answer'}))
	assert.strictEqual(detailRead(read, AsyncResult.initial(true)), read)
	assert.deepStrictEqual(AsyncResult.value(detailRead(read, outage)), Option.some('Saved body'))
	assert.isTrue(AsyncResult.isFailure(detailRead(AsyncResult.initial(), outage)))
})

it('drops refused detail and keeps it hidden until a version actually answers', () => {
	const refusal: AsyncResult.AsyncResult<string, AuthError | NotesError> = AsyncResult.fail(
		AuthError.make({error: 'access_denied', message: 'Not allowed'})
	)
	const denied = detailRead(AsyncResult.success('Protected body'), refusal)
	assert.isTrue(Option.isNone(AsyncResult.value(denied)))
	assert.strictEqual(detailRead(denied, AsyncResult.initial(true)), refusal)
	assert.strictEqual(detailRead(denied, AsyncResult.fail(NotesError.make({message: 'Unavailable'}))), refusal)
	assert.deepStrictEqual(
		AsyncResult.value(detailRead(denied, AsyncResult.success('New body'))),
		Option.some('New body')
	)
})

it('shows a closed draft’s rejection in the queue without moving or clearing the draft', () => {
	const draft = 'A saved thought'
	const problem = 'This note was deleted after it was saved.'
	const model = {...MODEL, draft, save: {problem}}
	const closed = notesScreen(model, NOW)
	assert.deepStrictEqual([closed.report, closed.draft], [problem, draft])
	const reopened = notesScreen({...model, composing: true}, NOW)
	assert.deepStrictEqual([reopened.report, reopened.saveProblem, reopened.draft], [undefined, problem, draft])
})

it('uses the saved cover while waiting, then shows every slide of the current gallery in order', () => {
	const detail = AsyncResult.success(
		NoteDetail.cases.Present.make({
			body: Option.some('A body'),
			item: NoteItem.make({
				author: Option.none(),
				coverRevision: Option.some('original'),
				createdAt: NOW,
				file: Option.none(),
				id: ID,
				image: Option.some('image/png' as const),
				issue: Option.none(),
				openUrl: Option.none(),
				source: 'TikTok',
				status: 'ready',
				summary: '',
				tags: [],
				title: 'Saved photos',
				url: Option.some('https://www.tiktok.com/@fixture/photo/1')
			}),
			savedText: Option.none()
		})
	)
	const fallback = notesScreen({...MODEL, detail}, NOW).detail
	assert.deepStrictEqual(fallback?.pictures, [`/api/images/${ID}/original`])
	const gallery = [`/api/notes/${ID}/media/new/0`, `/api/notes/${ID}/media/new/1`, `/api/notes/${ID}/media/new/2`]
	const current = notesScreen({...MODEL, detail, gallery: AsyncResult.success(gallery)}, NOW).detail
	assert.deepStrictEqual(current?.pictures, gallery)
})
