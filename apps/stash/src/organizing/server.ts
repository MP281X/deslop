import {
	Array,
	Boolean,
	Cause,
	DateTime,
	Duration,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	HashSet,
	Layer,
	Option,
	Path,
	Predicate,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {noteReader} from './read.ts'

import {Note, NoteChange, visibleStatus} from '#notes/contract.ts'
import type {NoteId} from '#notes/contract.ts'
import {coverName} from '#notes/cover.ts'
import {Runs} from '#notes/runs.ts'
import {Notes} from '#notes/server.ts'
import {asNotesError} from '#notes/writes.ts'

export const layerOrganizing = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const notes = yield* Notes
		const runs = yield* Runs

		const organizeNote = yield* noteReader()
		// The files each kept note owns: a preview or photo in images, an uploaded video or PDF in files.
		const listOwners = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct(Struct.pick(Note.fields, ['coverRevision', 'file', 'id'])),
			execute: () => sql`SELECT id, file, coverRevision FROM notes WHERE file IS NOT NULL OR coverRevision IS NOT NULL`
		})
		// A crash can leave an upload half received, a published file whose row never committed, a preview without its row's mark, or a deleted note's files; at start only files a kept note owns stay.
		const owners = yield* asNotesError(listOwners())
		const sweep = Effect.fnUntraced(function* (folder: string, keep: (name: string) => boolean) {
			yield* pipe(
				yield* fs.readDirectory(folder),
				Array.filter(name => !keep(name)),
				Effect.forEach(name => fs.remove(path.join(folder, name), {force: true, recursive: true}), {
					concurrency: 'unbounded',
					discard: true
				})
			)
		})
		const previews = HashSet.fromIterable(
			Array.flatMap(owners, owner => [
				...Array.fromOption(Option.map(owner.coverRevision, revision => coverName(owner.id, revision))),
				...Array.fromOption(Option.liftPredicate(owner.id, () => Option.contains(owner.file, 'image/jpeg')))
			])
		)
		const files = HashSet.fromIterable(
			pipe(
				owners,
				Array.filter(owner => Option.exists(owner.file, type => type !== 'image/jpeg')),
				Array.map(owner => owner.id)
			)
		)
		yield* asNotesError(
			Effect.all(
				[
					sweep(notes.directories.images, name => HashSet.has(previews, name)),
					sweep(notes.directories.files, name => HashSet.has(files, name)),
					sweep(notes.directories.root, name => !String.startsWith(name, 'upload-'))
				],
				{concurrency: 'unbounded'}
			)
		)

		// A note still organizing is pending work, so a restart or a request that ended early leaves it to be claimed again.
		const listOrganizing = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct(Struct.pick(Note.fields, ['createdAt', 'id'])),
			execute: () => sql`SELECT createdAt, id FROM notes WHERE status IN ('organizing', 'refreshing')`
		})
		const claim = runs.claim(asNotesError(listOrganizing()))
		// A commit that leaves a note organizing signals at once; the scan at start and each minute also claims a note whose signal was lost.
		yield* pipe(
			Stream.merge(Stream.tick('1 minute'), runs.signals),
			Stream.runForEach(() =>
				Effect.catch(claim, error => Effect.logWarning('The notes waiting to be organized could not be read', error))
			),
			Effect.forkScoped
		)

		const work = Effect.andThen(
			runs.waiting,
			Effect.flatMap(
				// A worker reads the note again when it starts, so a note deleted, finished or asked again while it waited runs as it is now.
				runs.start(
					Effect.fnUntraced(function* (id: NoteId) {
						const request = yield* runs.takeRequest(id)
						// Runs receives the transaction span from the capture's after-commit signal.
						const capture = pipe(
							request,
							Option.flatMap(span => span.parent),
							Option.filter((span): span is Tracer.Span => Predicate.isTagged(span, 'Span')),
							Option.filter(span => span.name === 'Notes.capture' || span.name === 'Notes.captureFile')
						)
						return yield* pipe(
							notes.findNote(id),
							Effect.flatMap(
								Option.match({
									onNone: () => Effect.void,
									onSome: note =>
										Boolean.match(visibleStatus(note.status) === 'organizing', {
											onFalse: () => Effect.void,
											onTrue: () =>
												organizeNote(
													note,
													Option.exists(
														capture,
														span =>
															DateTime.toEpochMillis(note.createdAt) >=
															Math.floor(Duration.toMillis(Duration.nanos(span.status.startTime)))
													)
												)
										})
								})
							),
							// A run that ends without settling its note, failed or not, marks it failed, so while the server runs no claim asks the provider again: one run asks until it has one answer, at most twice when the provider answers with an error. When even that write fails for good, the note is remembered as unrecorded and left alone. A restart cuts a run short and the next start asks again, so a charge can repeat. Only a stop or removal interrupts the write.
							Effect.onExit(exit =>
								Boolean.match(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause), {
									onFalse: () =>
										pipe(
											notes.persist(id, NoteChange.cases.stop.make({})),
											Effect.interruptible,
											Effect.ignore({log: 'Warn', message: 'A stopped tagging run could not be recorded'})
										),
									onTrue: () => Effect.void
								})
							),
							// A finished or cancelled capture must not keep its request's trace open; the pipeline links back to it instead.
							Effect.ensuring(runs.untrack(id)),
							Effect.withSpan('Notes.organize', {
								attributes: {'note.id': id},
								links: Option.toArray(Option.map(request, span => ({attributes: {'link.type': 'follows-from'}, span}))),
								root: true
							})
						)
					})
				),
				run => Effect.forEach(Option.toArray(run), Fiber.await, {concurrency: 1, discard: true})
			)
		)
		yield* Effect.forEach(Array.range(1, 8), () => pipe(work, Effect.forever, Effect.forkScoped), {
			concurrency: 1,
			discard: true
		})
	})
)
