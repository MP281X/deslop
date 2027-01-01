import {
	Array,
	Boolean,
	Cause,
	Context,
	DateTime,
	Effect,
	FiberMap,
	Layer,
	Number,
	Option,
	Queue,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	Struct
} from 'effect'
import type {Tracer} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {makeReader} from './read.ts'

import {NoteId, NotesError, failureOf} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {RETRY_MINUTES, asNotesError} from '#notes/writes.ts'
import {Pages} from '#rules/server.ts'

const READERS = 8

// Reads notes whole and links for agents, through the same extractors.
export class NoteReader extends Context.Service<NoteReader>()('@deslop/stash/organizing/server/NoteReader', {
	make: Effect.gen(makeReader)
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}

export const layerOrganizing = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const notes = yield* Notes
		const runs = yield* Runs
		const pages = yield* Pages
		const listOrganizing = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({id: NoteId, retries: Schema.Natural}),
			execute: () => sql`SELECT id, retries FROM notes WHERE status = 'organizing' ORDER BY createdAt DESC`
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

		const reader = yield* NoteReader
		const slots = yield* Semaphore.make(READERS)

		const organize = Effect.fnUntraced(function* (id: NoteId, request: Option.Option<Tracer.Span>) {
			const note = Option.getOrUndefined(yield* notes.findNote(id))
			if (note?.status !== 'organizing') return
			// Reserve a try only once a slot opens. A hard stop leaves it spent; an update
			// interrupts the fiber and gives it back. A changed share has its own budget.
			const current = sql`id = ${id} AND status = 'organizing' AND text = ${note.text}`
			const read = Effect.gen(function* () {
				if (note.retries > RETRY_MINUTES.length) {
					return yield* NotesError.make({message: 'Stash repeatedly stopped while reading this note.'})
				}
				const claimed = yield* asNotesError(
					sql`UPDATE notes SET retries = retries + 1 WHERE ${current} AND retries = ${note.retries} RETURNING id`
				)
				if (Array.isReadonlyArrayNonEmpty(claimed)) yield* reader.readWhole(note)
			})
			yield* detached(
				'Notes.organize',
				withOutcome(
					read.pipe(
						Effect.andThen(pages.touched),
						Effect.tapCause(cause => {
							if (Cause.hasInterruptsOnly(cause)) return Effect.void
							const end = Option.match(Cause.findErrorOption(cause), {
								onNone: () => ({failure: 'Transient' as const, issue: 'Tagging stopped before it finished.'}),
								onSome: error => ({failure: failureOf(error), issue: error.message})
							})
							// Tried for an hour: a note left waiting would be read, and paid for, again.
							return Effect.andThen(
								Effect.logWarning('A saved note could not be read', end.issue),
								notes.fail(note, end)
							).pipe(
								Effect.tapError(Effect.logWarning),
								Effect.retry({
									schedule: Schedule.spaced('10 seconds'),
									times: 360,
									while: error => Option.isNone(error.reason)
								})
							)
						}),
						Effect.catchTag('NotesError', () => Effect.void),
						Effect.onInterrupt(() =>
							Effect.ignore(
								sql`UPDATE notes SET retries = ${note.retries} WHERE ${current} AND retries = ${Number.increment(note.retries)}`,
								{log: 'Warn', message: 'A stopped read could not give back its try'}
							)
						)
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
				// A hard stop implicated every active read. Resume suspects one at a time
				// so a single crashing link cannot exhaust its neighbours' tries.
				Array.map(waiting, note => ({
					alone: note.retries > 0,
					id: note.id,
					onlyIfMissing: true,
					request: Option.none()
				}))
			)
			return Array.isReadonlyArrayNonEmpty(waiting)
		})
		yield* everySoOften(
			'Notes.retryDue',
			{every: '1 minute', failed: 'The notes to read could not be listed'},
			Effect.zipWith(retryDue, resume, Boolean.or)
		)
		// Stop the readers while the database is still open to give back their tries.
		yield* Effect.addFinalizer(() => FiberMap.clear(runs.running))
		// Each note as it is asked for, eight at a time, a new request in place of a read under way.
		yield* Stream.fromQueue(runs.requests).pipe(
			Stream.runForEach(asked =>
				FiberMap.run(
					runs.running,
					asked.id,
					organize(asked.id, asked.request).pipe(
						Semaphore.withPermits(slots, asked.alone ? READERS : 1),
						Effect.ignoreCause({log: 'Error', message: 'A saved note could not be read'})
					),
					Struct.pick(asked, ['onlyIfMissing'])
				)
			),
			Effect.forkScoped
		)
	})
)
