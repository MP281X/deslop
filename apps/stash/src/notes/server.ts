import type {Stream} from 'effect'
import {
	Array,
	Context,
	DateTime,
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
		readonly noteDetail: NoteId
		readonly noteRetirements: never
		readonly notes: never
		readonly stashGallery: string
		readonly stashProgress: never
	}
}

export const missing = NotesError.make({
	cause: Option.none(),
	message: 'No note has this id; find its id with search_notes.',
	reason: Option.none()
})

const removed = NotesError.make({
	cause: Option.none(),
	message: 'This note was deleted after it was saved.',
	reason: Option.some('Removed')
})

export class Notes extends Context.Service<Notes>()('@deslop/stash/notes/server/Notes', {
	make: Effect.fnUntraced(function* (directory: string) {
		const sql = yield* SqlClient.SqlClient
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const images = path.join(directory, 'images')
		const pictures = path.join(directory, 'pictures')
		const covers = yield* coverFiles(images)
		// A joined note leaves no files behind.
		const forgetFiles = Effect.fnUntraced(
			function* (note: Note) {
				yield* Effect.forEach(
					Option.toArray(Option.filter(note.coverRevision, revision => revision !== 'original')),
					revision => covers.remove(note.id, revision),
					{concurrency: 1, discard: true}
				)
				yield* covers.remove(note.id, 'original')
				yield* fs.remove(path.join(pictures, note.id), {force: true, recursive: true})
			},
			Effect.mapError(cause =>
				NotesError.make({
					cause: Option.some(cause),
					message: 'The note was joined, but its saved files could not be removed.',
					reason: Option.none()
				})
			)
		)
		const publications = yield* RcMap.make({lookup: (_id: NoteId) => Semaphore.make(1)})
		const runs = yield* Runs
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)

		yield* asNotesError(fs.makeDirectory(images, {mode: 0o700, recursive: true}))
		yield* asNotesError(fs.makeDirectory(pictures, {mode: 0o700, recursive: true}))
		const writes = yield* noteWrites(sql, runs, reactivity)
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
			yield* asNotesError(stageUpload(fs, partial, input.body))
			const publication = yield* RcMap.get(publications, input.id)
			return yield* pipe(
				Effect.gen(function* () {
					// Removal holds the same permit, so an upload either lands before it or finds its id retired.
					if (Option.isSome(yield* writes.retired.retired(input.id))) return yield* removed
					if (Option.isSome(yield* writes.findNote(input.id))) return false
					const stored = path.join(images, input.id)
					yield* asNotesError(fs.rename(partial, stored))
					yield* pipe(
						writes.insertNote(
							newNote(userId, {id: input.id, text: ''}, Option.none(), Option.some(input.type), Option.none())
						),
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
				const receivedAt = yield* DateTime.now
				const text = String.trim(input.text)
				if (String.isEmpty(text)) {
					return yield* NotesError.make({
						cause: Option.none(),
						message: 'Paste a link or write a note.',
						reason: Option.some('Invalid')
					})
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
				if (Option.isSome(yield* asNotesError(replay(input.id)))) return false
				if (Option.isSome(yield* writes.findNote(input.id))) return false
				return yield* Effect.scoped(receive(userId, input))
			}, withReactivity),
			change: writes.change,
			destination: writes.retired.destination,
			directories: {images, pictures, root: directory},
			findNote: writes.findNote,
			get,
			image: Effect.fn('Notes.image')(function* (id: NoteId, revision: CoverRevision) {
				return yield* asNotesError(Effect.flatMap(get(id), note => covers.read(note, revision)))
			}),
			persist: writes.persist,
			// A picture of a note read whole, by its place in the document.
			picture: Effect.fn('Notes.picture')(
				function* (id: NoteId, position: number) {
					const type = yield* pipe(
						writes.pictureType({noteId: id, position}),
						asNotesError,
						Effect.flatMap(Effect.fromOption)
					)
					return {bytes: yield* asNotesError(fs.readFile(path.join(pictures, id, `${position}`))), type}
				},
				Effect.catchTag('NoSuchElementError', () =>
					Effect.fail(
						NotesError.make({cause: Option.none(), message: 'This note has no such picture.', reason: Option.none()})
					)
				)
			),
			problem: (id: NoteId) => Option.liftPredicate('The result could not be saved.', () => runs.isUnrecorded(id)),
			// The note read whole: its pictures are written beside the old ones, which they replace once the rows commit.
			read: Effect.fn('Notes.read')(function* (
				id: NoteId,
				input: Omit<Parameters<typeof writes.read>[1], 'pictures'> & {readonly pictures: readonly Image[]}
			) {
				const staged = yield* asNotesError(fs.makeTempDirectory({directory: pictures, prefix: '.read-'}))
				const discard = Effect.ignore(fs.remove(staged, {force: true, recursive: true}), {
					log: 'Warn',
					message: 'Pictures of an unfinished read stay until the next start'
				})
				// A note removed meanwhile keeps nothing.
				if (
					!(yield* pipe(
						Effect.forEach(
							input.pictures,
							(picture, position) => fs.writeFile(path.join(staged, `${position}`), picture.bytes, {mode: 0o600}),
							{concurrency: 8, discard: true}
						),
						asNotesError,
						Effect.andThen(writes.read(id, {...input, pictures: Array.map(input.pictures, picture => picture.type)})),
						Effect.onError(() => discard)
					))
				) {
					return yield* discard
				}
				yield* fs.rename(path.join(pictures, id), `${staged}.old`).pipe(
					// A note read for the first time has no pictures to set aside.
					Effect.catchTag('PlatformError', () => Effect.void),
					Effect.andThen(fs.rename(staged, path.join(pictures, id))),
					Effect.andThen(fs.remove(`${staged}.old`, {force: true, recursive: true})),
					asNotesError,
					Effect.uninterruptible
				)
			}, withReactivity),
			// Removes a saved note and its files, retiring its id so queued resends do not bring it back.
			remove: Effect.fn('Notes.remove')(function* (id: NoteId) {
				const outcome = yield* runs.exclusive(
					Effect.uninterruptible(
						pipe(
							Effect.gen(function* () {
								const current = Option.getOrUndefined(yield* writes.findNote(id))
								if (current === undefined) {
									return {cancel: Option.none<Fiber.Fiber<void>>(), removed: Option.none<Note>()}
								}
								yield* writes.storeChange(current, NoteChange.cases.remove.make({into: Option.none()}))
								return {cancel: yield* runs.cancel(id), removed: Option.some(current)}
							}),
							sql.withTransaction,
							asNotesError
						)
					)
				)
				yield* Effect.forEach(Option.toArray(outcome.cancel), Fiber.await, {concurrency: 1, discard: true})
				yield* Effect.forEach(Option.toArray(outcome.removed), forgetFiles, {concurrency: 1, discard: true})
				return Option.isSome(outcome.removed)
			}, withReactivity),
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
				yield* Effect.forEach(Option.toArray(result.retired), forgetFiles, {concurrency: 1, discard: true})
				return result.kept
			}),
			// A note whose read failed is read again on behalf of whoever asked; any other is left as it is.
			retry: Effect.fn('Notes.retry')(function* (userId: UserId, id: NoteId) {
				if ((yield* get(id)).status !== 'failed') return
				yield* Effect.forEach(
					Option.toArray(
						yield* runs.exclusive(
							Effect.uninterruptible(
								writes
									.changeIn(id, NoteChange.cases.retry.make({requester: userId}))
									.pipe(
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
		onFailure: cause =>
			NotesError.make({
				cause: Option.some(cause),
				message: 'The notes folder could not be read.',
				reason: Option.none()
			}),
		onSuccess: Notes.layer
	})
)
