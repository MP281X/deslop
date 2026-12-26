import {
	Array,
	Boolean,
	Cause,
	DateTime,
	Effect,
	FiberMap,
	Layer,
	Number,
	Option,
	Queue,
	Ref,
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

import {NoteId, failureOf} from '#notes/contract.ts'
import type {NotesError} from '#notes/contract.ts'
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
			execute: now => sql`SELECT id FROM notes WHERE status = 'failed' AND retryAt <= ${now} ORDER BY retryAt, id`
		})
		const retryDue = Effect.gen(function* () {
			const due = yield* listFailed(yield* DateTime.now)
			for (const row of due) {
				yield* Schema.decodeUnknownEffect(Schema.Struct({id: NoteId}))(row).pipe(
					Effect.flatMap(note => notes.retry(note.id, {counted: true})),
					Effect.catch(error => Effect.logWarning('A failed note could not be asked again', error))
				)
			}
			return Array.isReadonlyArrayNonEmpty(due)
		})

		const reader = yield* Reader
		const slots = yield* Semaphore.make(8)

		// The notes read before Stash wrote any, the newest first. One that failed three times keeps what it has.
		const listUnwritten = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({id: NoteId}),
			execute:
				() => sql`SELECT id FROM notes WHERE status = 'ready' AND note IS NULL AND document IS NOT NULL AND retries < 3
				ORDER BY createdAt DESC`
		})
		// Without the AI's account each would fail alike, so the rest wait for the next round; those under way are paid for, and end.
		const refused = yield* Ref.make(false)
		const unwritten = Effect.fnUntraced(function* (id: NoteId, error: NotesError) {
			yield* Effect.logWarning('A note could not be written', error)
			yield* failureOf(error) === 'Unavailable'
				? Ref.set(refused, true)
				: Effect.ignore(notes.leaveUnwritten(id), {log: 'Warn'})
		})
		yield* everySoOften(
			'Notes.rewriteOld',
			{every: '30 minutes', failed: 'The old notes were not all written'},
			Stream.fromIterableEffect(listUnwritten()).pipe(
				Stream.onStart(Ref.set(refused, false)),
				// Half the slots stay free for what is saved meanwhile.
				Stream.mapEffect(
					note =>
						reader.rewrite(note.id).pipe(
							Effect.tapError(error => unwritten(note.id, error)),
							Effect.when(Effect.map(Ref.get(refused), Boolean.not)),
							Semaphore.withPermit(slots),
							Effect.option
						),
					{concurrency: 4}
				),
				Stream.filter(done => Option.isSome(Option.flatten(done))),
				Stream.runCount,
				Effect.map(Number.isGreaterThan(0))
			)
		)
		const organize = Effect.fnUntraced(function* (id: NoteId, request: Option.Option<Tracer.Span>) {
			const note = Option.getOrUndefined(yield* notes.findNote(id))
			if (note?.status !== 'organizing') return
			yield* detached(
				'Notes.organize',
				withOutcome(
					reader.readWhole(note).pipe(
						Effect.andThen(pages.touched),
						Effect.tapCause(cause => {
							if (Cause.hasInterruptsOnly(cause)) return Effect.void
							const end = Option.match(Cause.findErrorOption(cause), {
								onNone: () => ({failure: 'Transient' as const, issue: 'Tagging stopped before it finished.'}),
								onSome: error => ({failure: failureOf(error), issue: error.message})
							})
							// Tried for an hour: a note left waiting would be read, and paid for, again.
							return notes
								.fail(id, end, note.text)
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
		// What nothing reads though it waits: a restart cut it short, or its read could not start. The note saved last goes first.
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
