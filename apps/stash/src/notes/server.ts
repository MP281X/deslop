import type {Stream} from 'effect'
import {
	Boolean,
	Clock,
	Context,
	Effect,
	Fiber,
	FileSystem,
	Function,
	Layer,
	Option,
	Path,
	RcMap,
	Semaphore,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {dataDirectory} from '@deslop/runtime/server/store'
import type {UserId} from '@deslop/runtime/shared/auth'

import {captureLocation, newNote, savedLocation} from './changes.ts'
import {Note, NoteChange, NoteDestination, NotesError, visibleStatus} from './contract.ts'
import type {Capture, CoverRevision, FileType, Image, NoteId} from './contract.ts'
import {coverFiles} from './cover.ts'
import {migrations} from './migrations.ts'
import {Runs} from './runs.ts'
import {captureUrl} from './shared.ts'
import {stageUpload} from './upload.ts'
import {asNotesError, noteWrites} from './writes.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly notes: never
		readonly noteDetail: NoteId
		readonly noteRetirements: never
		readonly stashGallery: string
		readonly stashProgress: never
	}
}

export const missing = NotesError.make({message: 'No note has this id; find its id with search_notes.'})

const removed = NotesError.make({message: 'This note was deleted after it was saved.', reason: 'Removed'})

export class Notes extends Context.Service<Notes>()('@deslop/stash/notes/server/Notes', {
	make: Effect.fnUntraced(function* (directory: string) {
		const sql = yield* SqlClient.SqlClient
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const images = path.join(directory, 'images')
		const files = path.join(directory, 'files')
		const covers = yield* coverFiles(images)
		function removeFiles(note: Note) {
			return pipe(
				Effect.forEach(
					Option.toArray(Option.filter(note.coverRevision, revision => revision !== 'original')),
					revision => covers.remove(note.id, revision),
					{concurrency: 1, discard: true}
				),
				Effect.andThen(covers.remove(note.id, 'original')),
				Effect.andThen(fs.remove(path.join(files, note.id), {force: true})),
				Effect.mapError(cause =>
					NotesError.make({cause, message: 'The note was deleted, but its saved files could not be removed.'})
				)
			)
		}
		const publications = yield* RcMap.make({lookup: (_id: NoteId) => Semaphore.make(1)})
		const runs = yield* Runs
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)

		yield* asNotesError(fs.makeDirectory(images, {mode: 0o700, recursive: true}))
		yield* asNotesError(fs.makeDirectory(files, {mode: 0o700, recursive: true}))
		const writes = yield* noteWrites(sql, runs, reactivity)
		const storeImage = Effect.fnUntraced(function* (id: NoteId, image: Image) {
			const permit = yield* RcMap.get(publications, id)
			yield* pipe(
				Effect.flatMap(
					writes.findNote(id),
					Option.match({
						onNone: () => Effect.void,
						onSome: note =>
							covers.store(note, image, revision =>
								sql.withTransaction(writes.changeIn(id, NoteChange.cases.image.make({image: image.type, revision})))
							)
					})
				),
				Semaphore.withPermit(permit),
				runs.exclusive,
				asNotesError
			)
		}, Effect.scoped)

		// Capture replay follows the same retired chain, without asking the provider again.
		function replay(id: NoteId) {
			return Effect.flatMap(
				writes.retired.destination(id),
				NoteDestination.match({
					Joined: result => Effect.succeedSome(result.into),
					Missing: () => Effect.succeedNone,
					Removed: () => Effect.fail(removed)
				})
			)
		}

		const receive = Effect.fnUntraced(function* (
			userId: UserId,
			input: {body: Stream.Stream<Uint8Array, unknown>; id: NoteId; type: FileType}
		) {
			const partial = path.join(yield* asNotesError(fs.makeTempDirectoryScoped({directory, prefix: 'upload-'})), 'body')
			yield* asNotesError(stageUpload(fs, partial, input.type, input.body))
			const publication = yield* RcMap.get(publications, input.id)
			return yield* pipe(
				Effect.gen(function* () {
					// Removal holds the same permit, so an upload either lands before it or finds its id retired.
					if (Option.isSome(yield* writes.retired.retired(input.id))) return yield* removed
					if (Option.isSome(yield* writes.findNote(input.id))) return false
					const stored = path.join(
						Boolean.match(input.type === 'image/jpeg', {onFalse: () => files, onTrue: () => images}),
						input.id
					)
					yield* asNotesError(fs.rename(partial, stored))
					yield* pipe(
						writes.insertNote(newNote(userId, {id: input.id, text: ''}, Option.none(), Option.some(input.type))),
						asNotesError,
						Effect.onError(
							Function.constant(
								Effect.ignore(fs.remove(stored, {force: true}), {
									log: 'Warn',
									message: 'An unaccepted upload stays on disk'
								})
							)
						)
					)
					return true
				}),
				sql.withTransaction,
				Semaphore.withPermit(publication),
				asNotesError
			)
		})

		// The note, or the failure of an id no note has.
		function get(id: NoteId) {
			return Effect.flatMap(
				writes.findNote(id),
				Option.match({
					onNone: () => Effect.fail(missing),
					onSome: note =>
						Effect.succeed(
							Note.make({...Struct.pick(note, Struct.keys(Note.fields)), status: visibleStatus(note.status)})
						)
				})
			)
		}

		return {
			capture: Effect.fn('Notes.capture')(function* (userId: UserId, input: Capture) {
				const receivedAt = yield* Clock.currentTimeMillis
				const text = String.trim(input.text)
				if (String.isEmpty(text)) {
					return yield* NotesError.make({message: 'Paste a link or write a note.', reason: 'Invalid'})
				}
				const capture = {id: input.id, text}
				const location = captureLocation(capture, receivedAt)
				const url = Option.fromUndefinedOr(captureUrl(text))
				// The note and the work of organizing it commit together, so a request that ends early still leaves it to a worker.
				return yield* pipe(
					Effect.gen(function* () {
						const replayed = Option.getOrUndefined(yield* replay(input.id))
						if (replayed !== undefined) return {changed: false, id: replayed}
						const found = Option.getOrUndefined(yield* writes.findSaved({id: input.id, url}))
						if (found === undefined) {
							yield* writes.insertNote(newNote(userId, capture, url, Option.none(), location))
							return {changed: true, id: input.id}
						}
						const changed = yield* writes.share(found, capture, userId, location)
						// Keep the joined id retired, so its resend after deletion is refused as deleted.
						if (found.id !== input.id) {
							yield* Reactivity.mutation(writes.retire({id: input.id, mergedInto: Option.some(found.id)}), {
								noteDetail: [input.id]
							})
						}
						return {changed, id: found.id}
					}),
					sql.withTransaction,
					runs.exclusive,
					asNotesError
				)
			}, withReactivity),
			captureFile: Effect.fn('Notes.captureFile')(function* (
				userId: UserId,
				input: {body: Stream.Stream<Uint8Array, unknown>; id: NoteId; type: FileType}
			) {
				// A resend of a kept upload answers with its note and a deleted one as deleted, without reading the body again.
				return yield* Option.match(yield* asNotesError(replay(input.id)), {
					onNone: Effect.fnUntraced(function* () {
						if (Option.isSome(yield* writes.findNote(input.id))) return false
						return yield* Effect.scoped(receive(userId, input))
					}),
					onSome: () => Effect.succeed(false)
				})
			}, withReactivity),
			change: writes.change,
			destination: writes.retired.destination,
			directories: {files, images, root: directory},
			findNote: writes.findNote,
			get,
			image: Effect.fn('Notes.image')(function* (id: NoteId, revision: CoverRevision) {
				return yield* asNotesError(Effect.flatMap(get(id), note => covers.read(note, revision)))
			}),
			organized: writes.organized,
			persist: writes.persist,
			problem: (id: NoteId) => Option.liftPredicate('The result could not be saved.', () => runs.isUnrecorded(id)),
			regenerate: Effect.fn('Notes.regenerate')(function* (userId: UserId, id: NoteId) {
				yield* get(id)
				// Signal cancellation only after commit; the old run keeps its slot until cleanup, without holding up other saves.
				yield* Effect.forEach(
					Option.toArray(
						yield* runs.exclusive(
							Effect.uninterruptible(
								pipe(
									writes.changeIn(id, NoteChange.cases.retry.make({requester: userId})),
									Effect.andThen(writes.organizeLater(id)),
									sql.withTransaction,
									asNotesError,
									Effect.andThen(runs.cancel(id))
								)
							)
						)
					),
					Fiber.await,
					{concurrency: 1, discard: true}
				)
			}, withReactivity),
			remove: Effect.fn('Notes.remove')(
				function* (id: NoteId) {
					// No claim starts the note again between its deletion and the end of its run.
					return yield* runs.exclusive(
						// An upload of this id publishes under the same permit, so its file lands before the removal or never.
						Semaphore.withPermit(
							yield* RcMap.get(publications, id),
							Effect.gen(function* () {
								// A deletion that fails leaves the run and the answer it waits to store alone; it holds the permit already, so it does not write as a run does.
								const note = yield* pipe(
									writes.findNote(id),
									Effect.tap(
										Option.match({
											onNone: () => Effect.void,
											onSome: saved => writes.storeChange(saved, NoteChange.cases.remove.make({into: Option.none()}))
										})
									),
									sql.withTransaction,
									asNotesError
								)
								yield* runs.forget(id)
								// The run ends before its files go, so it cannot write a preview after them; its stores find no note.
								yield* runs.stop(id)
								yield* Option.match(note, {onNone: () => Effect.void, onSome: removeFiles})
								return Option.isSome(note)
							})
						)
					)
				},
				Effect.scoped,
				withReactivity
			),
			// Once the link is resolved: the note takes its canonical link, or joins the note already saved under it, which leaves it with no files; none says it is gone.
			resolved: Effect.fnUntraced(function* (id: NoteId, url: string) {
				const result = yield* pipe(
					Effect.gen(function* () {
						const current = Option.getOrUndefined(yield* writes.findNote(id))
						if (current === undefined) return {kept: Option.none<Note>(), retired: Option.none<Note>()}
						const saved = Option.getOrUndefined(yield* writes.findResolved({id, url}))
						if (saved === undefined) {
							yield* writes.storeChange(current, NoteChange.cases.resolve.make({url}))
							return {kept: yield* writes.findNote(id), retired: Option.none<Note>()}
						}
						yield* writes.share(saved, {id, text: current.text}, current.requester, savedLocation(current))
						yield* writes.storeChange(current, NoteChange.cases.remove.make({into: Option.some(saved.id)}))
						return {kept: Option.none<Note>(), retired: Option.some(current)}
					}),
					sql.withTransaction,
					runs.exclusive,
					asNotesError
				)
				yield* Option.match(result.retired, {onNone: () => Effect.void, onSome: removeFiles})
				return result.kept
			}),
			storeImage,
			tagEntries: writes.listTagEntries
		}
	})
}) {
	static readonly migrations = migrations
	static readonly layer = (directory: string) =>
		Layer.provide(Layer.effect(this, this.make(directory)), [this.migrations, Digest.layerWebCrypto])
}

export const layerNotes = Layer.unwrap(
	Effect.mapBoth(dataDirectory, {
		onFailure: cause => NotesError.make({cause, message: 'The notes folder could not be read.'}),
		onSuccess: Notes.layer
	})
)
