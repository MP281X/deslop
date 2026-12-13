import {Array, Effect, Function, Record, Schema, Stream, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {layerNotifications} from '@deslop/runtime/server/notifications'
import {UserId} from '@deslop/runtime/shared/auth'

import {Outlook, storedOutlook} from '#notes/changes.ts'
import {Note, NoteId} from '#notes/contract.ts'

// Failed notes whose automatic retries ran out. A permanent failure never had any, so it is never exhausted, even unscheduled at zero retries.
export const exhaustedNotes = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	return pipe(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				failure: Note.fields.failure,
				id: NoteId,
				requester: UserId,
				retryAt: Note.fields.retryAt
			}),
			execute: () => sql`SELECT id, requester, failure, retryAt FROM notes WHERE status = 'failed'`
		})(),
		Array.filter(note => Outlook.isAnyOf(['Exhausted'])(storedOutlook(note.failure, note.retryAt))),
		Array.groupBy(note => note.requester),
		Record.values,
		Array.map(notes => ({
			audience: {owner: Array.headNonEmpty(notes).requester},
			body: 'Automatic retries finished. Open Stash to try again.',
			keys: Array.map(notes, note => note.id),
			title: notes.length === 1 ? 'One save failed' : `${notes.length} saves failed`
		}))
	)
})

export const failedNotifications = layerNotifications({
	app: 'stash',
	cooldown: '15 minutes',
	eligible: Function.constTrue,
	events: Stream.tick('1 minute'),
	read: () => exhaustedNotes
})
