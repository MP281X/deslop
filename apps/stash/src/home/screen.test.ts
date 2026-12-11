import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {Action, StashRoute} from '#reads'

import {begin, initialModel, landed, settle, waitingNotes, writing} from './screen.ts'
import type {Model} from './screen.ts'

import {NoteId} from '#notes/contract.ts'
import type {NoteItem} from '#notes/contract.ts'

const ID = NoteId.make('00000000-0000-4000-8000-000000000001')

function note(status: NoteItem['status']) {
	return {
		author: Option.none(),
		coverRevision: Option.none(),
		createdAt: DateTime.makeUnsafe(0),
		file: Option.none(),
		id: ID,
		image: Option.none(),
		issue: Option.none(),
		openUrl: Option.none(),
		picture: Option.none(),
		read: false,
		source: 'Website' as const,
		status,
		summary: '',
		tags: [],
		title: 'A post',
		url: Option.some('https://example.com/post')
	} satisfies typeof NoteItem.json.Type
}

function listing(notes: Model['notes']) {
	return {...initialModel(StashRoute.Home({search: {range: Option.none()}})), notes} satisfies Model
}

function asked(model: Model, action: Action) {
	return Option.getOrThrow(begin(model, action))
}

it('keeps a deleted note waiting after its write succeeds, until the note leaves the list', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const shown = AsyncResult.success([note('ready')])
	const answered = settle(asked(listing(shown), remove), remove, Option.none())
	assert.deepStrictEqual(waitingNotes(answered), [ID])
	assert.isFalse(writing(answered))
	assert.deepStrictEqual(answered.writes, {count: 1, feedback: 'success'})
	assert.deepStrictEqual(waitingNotes(landed(answered, shown)), [ID])
	assert.deepStrictEqual(waitingNotes(landed(answered, AsyncResult.success([]))), [])
})

it('wakes a retried note at once when its write fails, and says why', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const answered = settle(
		asked(listing(AsyncResult.success([note('failed')])), retry),
		retry,
		Option.some('Stash did not answer in time.')
	)
	assert.deepStrictEqual(waitingNotes(answered), [])
	assert.deepStrictEqual(answered.problem, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(answered.writes, {count: 1, feedback: 'error'})
})

it('stops waiting when the note already changed before the write answered', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const sent = asked(listing(AsyncResult.success([note('failed')])), retry)
	const reading = landed(sent, AsyncResult.success([note('organizing')]))
	assert.deepStrictEqual(waitingNotes(reading), [ID])
	assert.deepStrictEqual(waitingNotes(settle(reading, retry, Option.none())), [])
})

it('sends no second write on a note that is still waiting', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const sent = asked(listing(AsyncResult.success([note('ready')])), remove)
	assert.isTrue(Option.isNone(begin(sent, remove)))
})
