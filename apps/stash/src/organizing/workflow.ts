import {Effect, Layer, Option, Predicate, Schema} from 'effect'

import {ClusterWorkflowEngine, SingleRunner} from 'effect/cluster'
import {Digest} from 'effect/crypto'
import {Activity, Workflow} from 'effect/workflow'
import type {WorkflowEngine} from 'effect/workflow'

import {Reader} from './read.ts'

import {NoteId, NotesError} from '#notes/contract.ts'
import type {Note} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {asNotesError} from '#notes/writes.ts'

// One read of a note, keyed by the note and which of its reads it is: a restart resumes the read it cut short, taking the answers each finished step already paid for, and a new ask starts the next.
const ReadNote = Workflow.make('ReadNote', {
	error: NotesError,
	idempotencyKey: read => `${read.id}/${read.attempt}`,
	payload: {attempt: Schema.Int, id: NoteId}
})

// The journal lives in Stash's database, run by this one server. A read takes the note as it is when it starts or resumes, so a note removed meanwhile is not read, and each paid step is an activity of the read, its answer kept in the journal.
export const layerReads = ReadNote.toLayer(
	Effect.fnUntraced(function* (read) {
		const reader = yield* Reader
		const journal = yield* Effect.context<WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance>()
		yield* Effect.forEach(
			Option.toArray(yield* asNotesError((yield* Notes).findNote(read.id))),
			note =>
				reader.readWhole(note, (name, success, execute) =>
					Effect.provideContext(Activity.make({error: NotesError, execute, name, success}), journal)
				),
			{concurrency: 1, discard: true}
		)
	})
).pipe(
	Layer.provideMerge(ClusterWorkflowEngine.layer),
	Layer.provide(SingleRunner.layer({runnerStorage: 'memory'})),
	Layer.provide(Digest.layerWebCrypto),
	Layer.orDie
)

// The read of a note to run: the first not finished, which is the one a restart cut short, or the next one for a new ask.
function unfinished(id: NoteId, attempt: number): Effect.Effect<number, never, WorkflowEngine.WorkflowEngine> {
	return ReadNote.executionId({attempt, id}).pipe(
		Effect.flatMap(executionId => ReadNote.poll(executionId)),
		Effect.flatMap(result =>
			Option.exists(result, found => Predicate.isTagged(found, 'Complete'))
				? unfinished(id, attempt + 1)
				: Effect.succeed(attempt)
		)
	)
}

// A read whose note was stopped or removed ends at its next step; one whose note still waits, as when the server stops, is left for the next start to resume.
const endUnwanted = Effect.fnUntraced(
	function* (read: typeof ReadNote.payloadSchema.Type) {
		if (Option.exists(yield* (yield* Notes).findNote(read.id), kept => kept.status !== 'failed')) return
		yield* ReadNote.interrupt(yield* ReadNote.executionId(read))
	},
	Effect.ignore({log: 'Warn', message: 'A stopped read could not be ended'})
)

// Reads the note through its journal.
export const readNote = Effect.fn('Workflow.readNote')(function* (note: Note) {
	const attempt = yield* unfinished(note.id, 0)
	yield* Effect.onInterrupt(ReadNote.execute({attempt, id: note.id}), () => endUnwanted({attempt, id: note.id}))
})
