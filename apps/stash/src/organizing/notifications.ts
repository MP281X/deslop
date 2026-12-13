import {Array, Effect, Function, Record, Schema, Stream, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {layerNotifications} from '@deslop/runtime/server/notifications'
import {UserId} from '@deslop/runtime/shared/auth'

import {NoteId} from '#notes/contract.ts'

// The worker has asked again three times, and the third run has also committed a failure.
export const exhaustedNotes = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	return pipe(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({id: NoteId, requester: UserId}),
			execute: () => sql`SELECT id, requester FROM notes WHERE status = 'failed' AND retryAt IS NULL`
		})(),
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
