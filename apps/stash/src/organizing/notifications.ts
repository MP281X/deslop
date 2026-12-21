import {Array, Clock, Duration, Effect, Function, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {UserId} from '@deslop/runtime/shared/auth'

import {RetryPlan, retryPlan} from '#notes/changes.ts'
import {Failure, Note, NoteId, Source} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'

// What went wrong, in the words of the failure's kind; the provider's own message stays private.
const FAILURE_WORDS = {
	Permanent: 'it cannot be read',
	Transient: 'reading it failed',
	Unavailable: 'the page didn’t load'
} as const satisfies Record<Failure, string>

const SOURCE_WORDS = {Note: 'a note', TikTok: 'TikTok', Website: 'the web', X: 'X'} as const satisfies Record<
	Source,
	string
>

// Each note shared in the last day whose automatic retries ran out, as its own notification with Retry; they stack as failed saves, and older failures stay in the app. A permanent failure never had any, so it is never exhausted, even unscheduled at zero retries.
export const exhaustedNotes = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const since = (yield* Clock.currentTimeMillis) - Duration.toMillis(Duration.days(1))
	return pipe(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				failure: Failure,
				id: NoteId,
				requester: UserId,
				retries: Note.fields.retries,
				source: Source,
				title: Schema.String
			}),
			execute: () =>
				sql`SELECT id, requester, failure, retries, source, title FROM saved_notes WHERE status = 'failed' AND retryAt IS NULL AND createdAt >= ${since}`
		})(),
		Array.filter(note => RetryPlan.isAnyOf(['Exhausted'])(retryPlan(note.failure, note.retries))),
		Array.map(note =>
			Notice.make({
				actions: Option.some('retry'),
				audience: {owner: note.requester},
				body: `Shared from ${SOURCE_WORDS[note.source]} · ${FAILURE_WORDS[note.failure]} after ${note.retries} tries.`,
				id: NoticeId.make(`save:${note.id}`),
				path: Option.some(`/notes/${encodeURIComponent(note.id)}`),
				subject: Option.some(note.id),
				thread: 'failed-saves',
				title: String.isEmpty(String.trim(note.title))
					? 'Couldn’t save a share'
					: `Couldn’t save “${String.slice(note.title, 0, 80)}”`
			})
		)
	)
})

// Retry reads that one note again, as the note's own Retry does.
export const failedNotifications = Layer.unwrap(
	Effect.map(Notes, notes =>
		layerNotifications({
			act: Effect.fnUntraced(function* (request) {
				if (request.action !== 'retry') return
				const id = yield* Schema.decodeEffect(NoteId)(yield* Effect.fromOption(request.notice.subject))
				yield* notes.retry(request.owner, id)
			}),
			app: 'stash',
			cooldown: '15 minutes',
			eligible: Function.constTrue,
			events: Stream.tick('1 minute'),
			read: () => exhaustedNotes
		})
	)
)
