import {
	Array,
	Boolean,
	Cause,
	DateTime,
	Effect,
	FiberMap,
	Layer,
	Option,
	Queue,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	Struct
} from 'effect'
import type {Tracer} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {Reader} from './read.ts'

import {NoteId, NoteChangeVersion, failureOf} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {Pages} from '#rules/server.ts'

export const layerOrganizing = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const notes = yield* Notes
		const runs = yield* Runs
		const pages = yield* Pages
		const listOrganizing = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({id: NoteId}),
			execute: () => sql`SELECT id FROM notes WHERE status = 'organizing' ORDER BY createdAt DESC`
		})

		// One malformed or unwritable note must not prevent the next retry. A successful claim consumes one attempt.
		const listFailed = SqlSchema.findAll({
			Request: Schema.DateTimeUtcFromMillis,
			Result: Schema.Unknown,
			execute: now => sql`SELECT id, version FROM notes JOIN note_changes USING (id)
				WHERE status = 'failed' AND retryAt <= ${now} ORDER BY retryAt, id`
		})
		const retryDue = Effect.gen(function* () {
			const due = yield* listFailed(yield* DateTime.now)
			for (const row of due) {
				yield* Schema.decodeUnknownEffect(NoteChangeVersion)(row).pipe(
					Effect.flatMap(note => notes.retry(note.id, Option.some(note.version))),
					Effect.catch(error => Effect.logWarning('A failed note could not be asked again', error))
				)
			}
			return Array.isReadonlyArrayNonEmpty(due)
		})

		const reader = yield* Reader
		const slots = yield* Semaphore.make(8)
		const organize = Effect.fnUntraced(function* (id: NoteId, request: Option.Option<Tracer.Span>) {
			// The version first: a note changed after it is read under a request of its own.
			const version = yield* notes.revision(id)
			const note = Option.getOrUndefined(yield* notes.findNote(id))
			if (note?.status !== 'organizing') return
			yield* detached(
				'Notes.organize',
				withOutcome(
					reader.readWhole(note, version).pipe(
						Effect.andThen(pages.touched),
						Effect.tapCause(cause => {
							if (Cause.hasInterruptsOnly(cause)) return Effect.void
							const end = Option.match(Cause.findErrorOption(cause), {
								onNone: () => ({failure: 'Transient' as const, issue: 'Tagging stopped before it finished.'}),
								onSome: error => ({failure: failureOf(error), issue: error.message})
							})
							// Tried for an hour: a note left waiting would be read, and paid for, again.
							return notes
								.fail(id, end, version)
								.pipe(
									Effect.tapError(Effect.logWarning),
									Effect.retry({
										schedule: Schedule.spaced('10 seconds'),
										times: 360,
										while: error => Option.isNone(error.reason)
									})
								)
						}),
						Effect.catchTag('NotesError', () => Effect.void)
					)
				),
				{attributes: {'note.id': id}, trigger: Option.getOrUndefined(request)}
			)
		})
		// What nothing reads though it waits: a restart cut it short, its tags changed while it was read, or its read could not start. The note saved last goes first.
		const resume = Effect.gen(function* () {
			const waiting = Array.filter(yield* listOrganizing(), note => !FiberMap.hasUnsafe(runs.running, note.id))
			yield* Queue.offerAll(
				runs.requests,
				Array.map(waiting, note => ({id: note.id, onlyIfMissing: true, request: Option.none()}))
			)
			return Array.isReadonlyArrayNonEmpty(waiting)
		})
		yield* everySoOften(
			'Notes.retryDue',
			{every: '1 minute', failed: 'The notes to read could not be listed'},
			Effect.zipWith(retryDue, resume, Boolean.or)
		)
		// Each note as it is asked for, eight at a time, a new request in place of a read under way.
		yield* Stream.fromQueue(runs.requests).pipe(
			Stream.runForEach(asked =>
				FiberMap.run(
					runs.running,
					asked.id,
					organize(asked.id, asked.request).pipe(
						Semaphore.withPermit(slots),
						Effect.ignoreCause({log: 'Error', message: 'A saved note could not be read'})
					),
					Struct.pick(asked, ['onlyIfMissing'])
				)
			),
			Effect.forkScoped
		)
	})
)
