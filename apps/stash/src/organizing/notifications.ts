import {Array, Clock, Duration, Effect, Option, Schema, String} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'

import {Failure, Note, NoteId, Source} from '#notes/contract.ts'

const SOURCE_WORDS = {
	Note: 'a note',
	TikTok: 'TikTok',
	Website: 'the web',
	X: 'X',
	YouTube: 'YouTube'
} as const satisfies Record<Source, string>

// Each note shared in the last day whose automatic retries ran out, as its own notification; they stack as failed saves, and older failures stay in the app. A permanent failure never had any, so it is never exhausted, even unscheduled at zero retries.
export const exhaustedNotes = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const since = (yield* Clock.currentTimeMillis) - Duration.toMillis(Duration.days(1))
	return Array.map(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				failure: Failure,
				id: NoteId,
				issue: Schema.String,
				retries: Note.fields.retries,
				source: Source,
				title: Schema.String
			}),
			execute: () =>
				sql`SELECT id, failure, issue, retries, source, title FROM notes WHERE status = 'failed' AND failure != 'Permanent' AND retryAt IS NULL AND createdAt >= ${since}`
		})(),
		note =>
			Notice.make({
				// Only what the AI account needs is worth a person's words; why a read failed can name what was shared.
				body: `Shared from ${SOURCE_WORDS[note.source]} · ${note.failure === 'Unavailable' ? note.issue : `reading it failed after ${note.retries} tries.`}`,
				id: NoticeId.make(`save:${note.id}`),
				path: Option.some(Tile.address(note.id)),
				thread: 'failed-saves',
				title: String.isEmpty(String.trim(note.title))
					? 'Couldn’t save a share'
					: `Couldn’t save “${String.slice(note.title, 0, 80)}”`
			})
	)
})

export const failedNotifications = layerNotifications({
	access: 'user',
	cooldown: '15 minutes',
	every: '1 minute',
	read: exhaustedNotes
})
