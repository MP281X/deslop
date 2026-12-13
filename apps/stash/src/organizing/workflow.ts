import {Effect, Function, Layer, Option, Schema} from 'effect'

import {ClusterWorkflowEngine, SingleRunner} from 'effect/cluster'
import {Digest} from 'effect/crypto'
import {Activity, Workflow} from 'effect/workflow'
import type {WorkflowEngine} from 'effect/workflow'

import {Reader} from './read.ts'

import {NoteId, NotesError} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'

// A restart joins the same execution until a changed capture or a retry commits a new version.
const ReadNote = Workflow.make('ReadNoteRevision', {
	error: NotesError,
	idempotencyKey: read => `${read.id}/revision/${read.version}`,
	payload: {id: NoteId, version: Schema.Int}
})

export type Read = typeof ReadNote.payloadSchema.Type

const superseded = NotesError.make({
	cause: Option.none(),
	message: 'The note changed while it was being read.',
	reason: Option.none()
})

// Take the permit inside the workflow. SingleRunner can redeliver work without going through a queue worker.
export const layerReads = ReadNote.toLayer(
	Effect.fnUntraced(function* (read) {
		const reader = yield* Reader
		const notes = yield* Notes
		const journal = yield* Effect.context<WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance>()
		const current = notes.current(read.id, read.version)
		const validate = Effect.filterOrFail(current, Function.identity, () => superseded)
		yield* (yield* Runs).reading(
			Effect.gen(function* () {
				const note = Option.getOrUndefined(yield* notes.findNote(read.id))
				if (
					note === undefined ||
					note.status === 'failed' ||
					(note.status === 'ready' && (Option.isSome(note.document) || Option.isSome(note.rereadIssue))) ||
					!(yield* current)
				) {
					return
				}
				yield* reader.readWhole(
					note,
					(name, success, execute) =>
						Effect.provideContext(
							Activity.make({error: NotesError, execute: Effect.andThen(validate, execute), name, success}),
							journal
						),
					read.version
				)
			})
		)
	})
).pipe(
	Layer.provideMerge(ClusterWorkflowEngine.layer),
	Layer.provide(SingleRunner.layer({runnerStorage: 'memory'})),
	Layer.provide(Digest.layerWebCrypto),
	Layer.orDie
)

// Cancellation of the caller during shutdown must leave a wanted read resumable.
const endUnwanted = Effect.fnUntraced(
	function* (read: Read) {
		if (yield* (yield* Notes).current(read.id, read.version)) return
		yield* ReadNote.interrupt(yield* ReadNote.executionId(read))
	},
	Effect.ignore({log: 'Warn', message: 'A stopped read could not be ended'})
)

export const readNote = Effect.fn('Workflow.readNote')(function* (read: Read) {
	yield* Effect.onInterrupt(ReadNote.execute(read), () => endUnwanted(read))
})
