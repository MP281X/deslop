import {Array, Effect, Function, Record, Schema, Stream, Struct, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'
import {UserId} from '@deslop/runtime/shared/auth'

import {RetryPlan, retryPlan} from '#notes/changes.ts'
import {Failure, Note, NoteId} from '#notes/contract.ts'

// Failed notes whose automatic retries ran out. A permanent failure never had any, so it is never exhausted, even unscheduled at zero retries.
export const exhaustedNotes = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	return pipe(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({failure: Failure, id: NoteId, requester: UserId, retries: Note.fields.retries}),
			execute: () => sql`SELECT id, requester, failure, retries FROM notes WHERE status = 'failed' AND retryAt IS NULL`
		})(),
		Array.filter(note => RetryPlan.isAnyOf(['Exhausted'])(retryPlan(note.failure, note.retries))),
		Array.groupBy(Struct.get('requester')),
		Record.values,
		Array.map(notes =>
			Notice.make({
				audience: {owner: Array.headNonEmpty(notes).requester},
				body: 'Automatic retries finished. Open Stash to try again.',
				keys: Array.map(notes, Struct.get('id')),
				title: notes.length === 1 ? 'One save failed' : `${notes.length} saves failed`
			})
		)
	)
})

export const failedNotifications = layerNotifications({
	app: 'stash',
	cooldown: '15 minutes',
	eligible: Function.constTrue,
	events: Stream.tick('1 minute'),
	read: () => exhaustedNotes
})
