import {Cause, DateTime, Effect, Fiber, Function, Layer, Metric, Option, Result, Schema, Stream, Struct} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {readNote} from './workflow.ts'

import {Note, NoteChange, NoteId, NoteChangeVersion, failureOf} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {asNotesError} from '#notes/writes.ts'
import {Pages} from '#rules/server.ts'

const notesProcessed = Metric.counter('stash.notes.processed', {description: 'Notes read and organized'})
const notesFailed = Metric.counter('stash.notes.failed', {description: 'Notes whose read failed'})

export const layerOrganizing = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const notes = yield* Notes
		const runs = yield* Runs
		const pages = yield* Pages
		const listOrganizing = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct(Struct.pick(Note.fields, ['createdAt', 'id'])),
			execute: () => sql`SELECT createdAt, id FROM notes WHERE status = 'organizing'`
		})
		const claim = runs.claim(asNotesError(listOrganizing()))
		// A commit signals at once. The periodic scan also claims a note whose signal was lost.
		yield* Stream.merge(Stream.tick('1 minute'), runs.signals).pipe(
			Stream.runForEach(() =>
				Effect.catch(claim, error => Effect.logWarning('The notes waiting to be organized could not be read', error))
			),
			Effect.forkScoped
		)

		// One malformed or unwritable note must not prevent the next retry. A successful claim consumes one attempt.
		const listFailed = SqlSchema.findAll({
			Request: Schema.DateTimeUtcFromMillis,
			Result: Schema.Unknown,
			execute: now => sql`SELECT id, requester, version FROM notes JOIN note_changes USING (id)
				WHERE status = 'failed' AND retryAt <= ${now} ORDER BY retryAt, id`
		})
		type Failed = typeof Failed.Type
		const Failed = Schema.Struct({...NoteChangeVersion.fields, requester: Note.fields.requester})
		const retryDue = Effect.gen(function* () {
			for (const row of yield* listFailed(yield* DateTime.now)) {
				yield* Schema.decodeUnknownEffect(Failed)(row).pipe(
					Effect.flatMap(note => notes.retry(note.requester, note.id, Option.some(note.version))),
					Effect.catch(error => Effect.logWarning('A failed note could not be asked again', error))
				)
			}
		})
		yield* Stream.tick('1 minute').pipe(
			Stream.runForEach(() =>
				Effect.catch(retryDue, error => Effect.logWarning('The failed notes could not be listed', error))
			),
			Effect.forkScoped
		)

		const pending = SqlSchema.findOneOption({
			Request: NoteId,
			Result: NoteChangeVersion,
			execute: id =>
				sql`SELECT id, version FROM notes JOIN note_changes USING (id) WHERE id = ${id} AND status = 'organizing'`
		})
		const organize = Effect.fnUntraced(function* (id: NoteId) {
			const request = yield* runs.takeRequest(id)
			const read = Option.getOrUndefined(yield* asNotesError(pending(id)))
			if (read === undefined) return
			yield* detached(
				'Notes.organize',
				withOutcome(
					readNote(read).pipe(
						Effect.trackSuccesses(notesProcessed, Function.constant(1)),
						Effect.andThen(pages.touched),
						Effect.catchTag('NotesError', error =>
							Effect.andThen(
								Metric.update(notesFailed, 1),
								notes.persist(
									id,
									NoteChange.cases.fail.make({failure: failureOf(error), issue: error.message}),
									read.version
								)
							)
						),
						Effect.onError(cause =>
							Cause.hasInterruptsOnly(cause)
								? Effect.void
								: notes
										.persist(id, NoteChange.cases.stop.make({}), read.version)
										.pipe(
											Effect.interruptible,
											Effect.ignore({log: 'Warn', message: 'A stopped tagging run could not be recorded'})
										)
						)
					)
				),
				{attributes: {'note.id': id}, trigger: Option.getOrUndefined(request)}
			)
		})
		// Eight workers, each holding its slot until its run ends. A queued token only says a note waits; which note starts is picked when a slot frees.
		yield* Stream.fromEffectRepeat(runs.waiting).pipe(
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- Fiber.await returns an Exit even for a cancelled note. Its failure cannot interrupt the other workers.
			Stream.mapEffect(
				() => Effect.flatMap(runs.start(organize), run => Effect.transposeOption(Option.map(run, Fiber.await))),
				{concurrency: 8, unordered: true}
			),
			Stream.runDrain,
			Effect.forkScoped
		)

		// A pre-document note keeps its old content on failure. Only that note waits for its next model attempt.
		const unread = SqlSchema.findOneOption({
			Request: Schema.DateTimeUtcFromMillis,
			Result: Schema.Struct({...NoteChangeVersion.fields, retries: Schema.Int}),
			execute: now => sql`SELECT id, version, retries FROM notes JOIN note_changes USING (id)
				WHERE document IS NULL AND rereadIssue IS NULL AND status = 'ready' AND (retryAt IS NULL OR retryAt <= ${now})
				ORDER BY createdAt, id LIMIT 1`
		})
		yield* Effect.gen(function* () {
			const note = Option.getOrUndefined(yield* asNotesError(unread(yield* DateTime.now)))
			if (note === undefined) return yield* Effect.sleep('1 minute')
			const outcome = yield* Effect.result(
				detached('Notes.reread', withOutcome(readNote(Struct.pick(note, ['id', 'version']))), {
					attributes: {'note.id': note.id}
				})
			)
			if (Result.isSuccess(outcome)) return yield* pages.touched
			// The AI's setup was the model's reason before it had its own, so both still wait for the next attempt.
			if (
				Option.exists(outcome.failure.reason, reason => reason === 'Model' || reason === 'Unavailable') &&
				note.retries < 2
			) {
				return yield* notes.defer(note.id, note.version)
			}
			yield* notes.persist(note.id, NoteChange.cases.reread.make({issue: outcome.failure.message}), note.version)
		}).pipe(
			Effect.catch(error =>
				Effect.andThen(Effect.logWarning('A saved note was not read again', error), Effect.sleep('1 minute'))
			),
			Effect.forever,
			Effect.forkScoped
		)
	})
)
