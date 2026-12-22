import {NodeServices} from '@effect/platform-node'

import type {Stream} from 'effect'
import {
	Array,
	Cache,
	Context,
	DateTime,
	Effect,
	Equal,
	Fiber,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Number,
	Option,
	Path,
	Predicate,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {sweepDeletions, undoUntil} from '@deslop/runtime/server/deletions'
import {dataDirectory} from '@deslop/runtime/server/store'
import type {UserId} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import {captureLocation, newNote} from './changes.ts'
import {Capture, Note, NoteChange, NoteDestination, NoteId, NotesError} from './contract.ts'
import type {CoverRevision, FileType, Image, Source, TagName} from './contract.ts'
import {coverFiles} from './cover.ts'
import {migrations} from './migrations.ts'
import type {NoteFiles} from './migrations.ts'
import {pictureFiles} from './pictures.ts'
import {Runs} from './runs.ts'
import {FENCED_CODE, captureKey, captureUrl, imageKey, sizeTitle} from './shared.ts'
import type {PictureSize} from './shared.ts'
import {stageUpload} from './upload.ts'
import {asNotesError, noteWrites} from './writes.ts'
import type {asStorageNotesError} from './writes.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly noteDetail: NoteId
		readonly noteRetirements: never
		readonly notes: never
		readonly stashGallery: string
	}
}

export const missing = NotesError.make({
	message: 'No note has this id; find its id with search_notes.',
	reason: Option.none()
})

const removed = NotesError.make({message: 'This note was deleted after it was saved.', reason: Option.some('Removed')})

// A document with each saved picture's shape as its Markdown title, as `](picture:3 "1200x630")`; code keeps its text as written, and the rows are read only when the document shows a picture.
const sizedDocument = Effect.fnUntraced(function* (
	markdown: string,
	pictures: {
		readonly rows: Effect.Effect<readonly {readonly folder: string; readonly position: number}[]>
		readonly shapes: Cache.Cache<string, Option.Option<PictureSize>>
	}
) {
	const parts = String.split(markdown, FENCED_CODE)
	const positions = pipe(
		parts,
		Array.filter((_, index) => index % 2 === 0),
		Array.flatMap(part => Array.fromIterable(String.matchAll(part, /\]\(picture:(?<position>\d{1,4})\)/gu))),
		Array.filterMap(found => Result.fromOption(Number.parse(found[1] ?? ''), Function.constVoid)),
		HashSet.fromIterable
	)
	if (HashSet.size(positions) === 0) return markdown
	const rows = Array.filter(yield* pictures.rows, row => HashSet.has(positions, row.position))
	const titles = Array.getSomes(
		Array.zipWith(
			rows,
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- a shape lookup cannot fail; a picture without one answers none.
			yield* Effect.forEach(rows, row => Cache.get(pictures.shapes, `${row.folder}/${row.position}`), {concurrency: 8}),
			(row, shape) =>
				Option.map(shape, found =>
					Tuple.make(`](picture:${row.position})`, `](picture:${row.position} "${sizeTitle(found)}")`)
				)
		)
	)
	return pipe(
		parts,
		Array.map((part, index) =>
			index % 2 === 1 ? part : Array.reduce(titles, part, (text, link) => String.replaceAll(text, link[0], link[1]))
		),
		Array.join('')
	)
})

export class Notes extends Context.Service<Notes>()('@deslop/stash/notes/server/Notes', {
	make: Effect.fnUntraced(function* (directory: string) {
		const sql = yield* SqlClient.SqlClient
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const images = path.join(directory, 'images')
		const pictures = path.join(directory, 'pictures')
		const covers = yield* coverFiles(images)
		yield* asNotesError(fs.makeDirectory(images, {mode: 0o700, recursive: true}))
		yield* asNotesError(fs.makeDirectory(pictures, {mode: 0o700, recursive: true}))
		const directories = {images, pictures, root: directory}
		const files = yield* asNotesError(pictureFiles(sql, directories))
		// A picture's shape by its file: a read writes a new folder, so a file's shape never changes.
		const shapes = yield* Cache.make({capacity: 8192, lookup: files.size})
		// A joined note leaves no files behind.
		const forgetFiles = Effect.fnUntraced(
			function* (note: Note, folder: Option.Option<string>) {
				yield* note.coverRevision.pipe(
					Option.filter(revision => revision !== 'original'),
					Option.toArray,
					Effect.forEach(revision => covers.remove(note.id, revision), {concurrency: 1, discard: true})
				)
				yield* covers.remove(note.id, 'original')
				yield* Effect.forEach(Option.toArray(folder), files.discard, {concurrency: 1, discard: true})
			},
			Effect.mapError(cause =>
				NotesError.make({
					cause: Option.some(cause),
					message: 'The note was joined, but its saved files could not be removed.',
					reason: Option.none()
				})
			)
		)
		const publication = yield* keyedLock<NoteId>()
		const runs = yield* Runs
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)

		const writes = yield* noteWrites(sql, runs, reactivity, files.preview)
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

		const digest = yield* Digest.Digest

		// A capture or upload that repeats a saved note leaves its id retired into it, so a resend after deletion is refused as deleted.
		function retireInto(id: NoteId, found: Note) {
			return Reactivity.mutation(writes.retire({id, mergedInto: Option.some(found.id)}), {noteDetail: [id]})
		}

		const receive = Effect.fnUntraced(function* (
			userId: UserId,
			input: {body: Stream.Stream<Uint8Array, unknown>; id: NoteId; type: FileType}
		) {
			const partial = path.join(yield* asNotesError(fs.makeTempDirectoryScoped({directory, prefix: 'upload-'})), 'body')
			yield* asNotesError(stageUpload(fs, partial, input.body))
			// The same photo shared again is the same bytes; one encoded again is not recognised.
			const identity = imageKey(
				yield* asNotesError(Effect.flatMap(fs.readFile(partial), bytes => digest.digestHex(Digest.sha256, bytes)))
			)
			return yield* pipe(
				Effect.gen(function* () {
					// Removal holds the same permit, so an upload either lands before it or finds its id retired.
					const prior = Option.getOrUndefined(yield* replay(input.id))
					if (Predicate.isNotUndefined(prior)) return {id: prior, inserted: false}
					if (Option.isSome(yield* writes.findNote(input.id))) return {id: input.id, inserted: false}
					const found = Option.getOrUndefined(yield* writes.findSaved({id: input.id, identity}))
					// The same photo again brings no words, so the note it repeats has nothing new to read.
					if (Predicate.isNotUndefined(found)) {
						if (Option.isSome(found.deleteAt)) {
							yield* writes.saveAgain(found, userId, {id: input.id, words: Option.none()})
						}
						yield* retireInto(input.id, found)
						return {id: found.id, inserted: false}
					}
					const stored = path.join(images, input.id)
					yield* asNotesError(fs.rename(partial, stored))
					yield* pipe(
						writes.insertNote(
							newNote(userId, {id: input.id, text: ''}, Option.none(), Option.some(input.type), Option.none(), identity)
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
					return {id: input.id, inserted: true}
				}),
				sql.withTransaction,
				stored => publication(input.id, stored),
				asNotesError
			)
		})

		// The note, or the failure of an id no note has.
		function get(id: NoteId) {
			return Effect.flatMap(
				writes.findNote(id),
				Option.match({
					onNone: () => Effect.fail(missing),
					onSome: note => Effect.succeed(Note.make(Struct.pick(note, Struct.keys(Note.fields))))
				})
			)
		}

		// The note a share made or brought back, which its Undo deletes; none when it left an earlier note as it was. An id not seen yet is retired as removed.
		const madeBy = Effect.fnUntraced(function* (id: NoteId) {
			const own = yield* writes.findStored(id)
			if (Option.isSome(own)) return Option.filter(own, note => Option.isNone(note.savedAgainAs))
			const row = yield* writes.retired.retired(id)
			if (Option.isNone(row)) {
				yield* Reactivity.mutation(writes.retire({id, mergedInto: Option.none()}), {noteDetail: [id]})
				return Option.none()
			}
			return Option.filter(
				Option.flatten(yield* Effect.transposeOption(Option.map(row.value.mergedInto, writes.findStored))),
				note => Option.contains(note.savedAgainAs, id)
			)
		})

		// Changes a note in one turn with its run, and stops the run; the fiber given back is the run's, until its cleanup ends.
		const stopping = Effect.fnUntraced(function* <A, E extends Parameters<typeof asStorageNotesError>[0], R>(
			id: NoteId,
			change: Effect.Effect<Option.Option<A>, E, R>
		) {
			return yield* pipe(
				change,
				Effect.flatMap(
					Effect.fnUntraced(function* (changed) {
						return Option.isNone(changed)
							? Option.none()
							: Option.some({changed: changed.value, run: yield* runs.cancel(id, {removed: true})})
					})
				),
				sql.withTransaction,
				asNotesError,
				Effect.uninterruptible,
				runs.exclusive
			)
		})

		// Deletes a note and its files for good, retiring its id so queued resends do not bring it back.
		const purge = Effect.fnUntraced(function* (id: NoteId, wanted: (note: Note) => boolean) {
			const purged = yield* stopping(
				id,
				Effect.gen(function* () {
					const current = Option.getOrUndefined(Option.filter(yield* writes.findStored(id), wanted))
					if (Predicate.isUndefined(current)) return Option.none()
					const first = yield* writes.pictures.picture({noteId: id, position: 0})
					yield* writes.pictures.refreshPeers(id, Option.flatMap(first, Struct.get('fingerprint')))
					yield* writes.storeChange(current, NoteChange.cases.remove.make({into: Option.none()}))
					return Option.some({folder: Option.map(first, Struct.get('folder')), note: current})
				})
			)
			if (Option.isNone(purged)) return
			// The run writes the note's files, so they go once it ended.
			if (Option.isSome(purged.value.run)) yield* Fiber.await(purged.value.run.value)
			yield* publication(id, forgetFiles(purged.value.changed.note, purged.value.changed.folder))
		}, withReactivity)
		yield* sweepDeletions(Note.table, {
			id: NoteId,
			keys: ['notes'],
			purge: (id, due) => purge(id, note => Option.exists(note.deleteAt, DateTime.isLessThanOrEqualTo(due)))
		})

		return {
			capture: Effect.fn('Notes.capture')(function* (userId: UserId, input: Capture) {
				const receivedAt = yield* DateTime.now
				const text = String.trim(input.text)
				if (String.isEmpty(text)) {
					return yield* NotesError.make({message: 'Nothing to save.', reason: Option.some('Invalid')})
				}
				const capture = Capture.make({id: input.id, text})
				const location = captureLocation(capture, receivedAt)
				const url = Option.fromUndefinedOr(captureUrl(text))
				// The note and the work of organizing it commit together, so a request that ends early still leaves it to a worker.
				return yield* pipe(
					Effect.gen(function* () {
						const replayed = Option.getOrUndefined(yield* replay(input.id))
						if (Predicate.isNotUndefined(replayed)) return {changed: false, id: replayed}
						const identity = captureKey(text)
						const found = Option.getOrUndefined(yield* writes.findSaved({id: input.id, identity}))
						if (Predicate.isUndefined(found)) {
							yield* writes.insertNote(newNote(userId, capture, url, Option.none(), location, identity))
							return {changed: true, id: input.id}
						}
						const changed = yield* writes.share(found, capture, userId, location)
						if (found.id !== input.id) yield* retireInto(input.id, found)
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
				const prior = Option.getOrUndefined(yield* asNotesError(replay(input.id)))
				if (Predicate.isNotUndefined(prior)) return {id: prior, inserted: false}
				if (Option.isSome(yield* writes.findNote(input.id))) return {id: input.id, inserted: false}
				return yield* Effect.scoped(receive(userId, input))
			}, withReactivity),
			current: writes.current,
			defer: writes.defer,
			directories,
			findNote: writes.findNote,
			get,
			image: Effect.fn('Notes.image')(function* (id: NoteId, revision: CoverRevision) {
				return yield* asNotesError(Effect.flatMap(get(id), note => covers.read(note, revision)))
			}),
			// The newest saved note matching optional source and tag filters; fails clearly when none match.
			latest: Effect.fn('Notes.latest')(function* (input: {
				readonly source: Option.Option<Source>
				readonly tag: Option.Option<TagName>
			}) {
				const tag = Option.map(input.tag, raw => String.toLowerCase(String.replace(String.trim(raw), /^#/u, '')))
				const found = yield* asNotesError(writes.findLatest({source: input.source, tag}))
				if (Option.isNone(found)) {
					return yield* NotesError.make({
						message:
							Option.isNone(input.source) && Option.isNone(input.tag)
								? 'No saved notes yet.'
								: 'No saved note matches that filter; try search_notes.',
						reason: Option.none()
					})
				}
				return Note.make(Struct.pick(found.value, Struct.keys(Note.fields)))
			}),
			persist: writes.persist,
			picture: Effect.fn('Notes.picture')(
				(id: NoteId, position: number, revision: Option.Option<string> = Option.none()) =>
					publication(
						id,
						writes.pictures.shown({noteId: id, position}).pipe(
							Effect.flatMap(row => files.read(row, position, revision)),
							asNotesError
						)
					)
			),
			// Publish only complete, immutable folders. The committed row is the pointer, even after a crash.
			read: Effect.fn('Notes.read')(function* (
				id: NoteId,
				input: Omit<Parameters<typeof writes.read>[1], 'pictures'> & {readonly pictures: readonly Image[]}
			) {
				const staged = yield* asNotesError(files.stage(input.pictures))
				yield* Effect.forEach(
					Option.toArray(yield* publication(id, writes.read(id, {...input, pictures: staged}))),
					files.discard,
					{concurrency: 1, discard: true}
				)
			}, withReactivity),
			// Hides the note everywhere at once; the sweep deletes it unless it is brought back first. It answers without waiting for a run's cleanup, which may outlast the time an Undo has.
			remove: Effect.fn('Notes.remove')(function* (id: NoteId) {
				return Option.isSome(
					yield* stopping(
						id,
						Effect.gen(function* () {
							const current = yield* writes.findNote(id)
							if (Option.isSome(current)) yield* writes.hide(current.value, yield* undoUntil)
							return current
						})
					)
				)
			}, withReactivity),
			// Undoes a removal, whole as it was, unless the note is gone for good.
			restore: Effect.fn('Notes.restore')(function* (id: NoteId) {
				return yield* pipe(
					Effect.gen(function* () {
						const current = yield* writes.findStored(id)
						if (Option.isSome(current) && Option.isSome(current.value.deleteAt)) yield* writes.restore(current.value)
						return Option.isSome(current)
					}),
					sql.withTransaction,
					runs.exclusive,
					asNotesError
				)
			}, withReactivity),
			// A note whose read failed is read again on behalf of whoever asked; any other is left as it is.
			retry: Effect.fn('Notes.retry')(function* (
				userId: UserId,
				id: NoteId,
				version: Option.Option<number> = Option.none()
			) {
				if (Option.isNone(version)) yield* get(id)
				yield* Effect.forEach(
					Option.toArray(
						yield* runs.exclusive(
							Effect.uninterruptible(
								pipe(
									writes.retry(id, userId, version),
									sql.withTransaction,
									asNotesError,
									Effect.flatMap(changed => (changed ? runs.cancel(id) : Effect.succeedNone))
								)
							)
						)
					),
					Fiber.await,
					{concurrency: 1, discard: true}
				)
			}, withReactivity),
			revision: writes.revision,
			// The note's Markdown with each saved picture's shape as its title, so a reader reserves its place before it loads.
			sized: (id: NoteId, markdown: string) =>
				sizedDocument(markdown, {
					// A picture whose rows or header cannot be read is drawn at its own shape once it loads.
					rows: Effect.map(Effect.option(writes.pictures.pictures(id)), Option.getOrElse(Array.empty)),
					shapes
				}),
			// A picture of a note read whole, by its place in the document.
			tagEntries: writes.listTagEntries,
			// Undoes a share by its id: the note it made goes; an id not seen yet is retired as removed, so its upload still on the way is refused; a share that repeated an earlier note leaves that note, unless that share brought it back from being deleted.
			undo: Effect.fn('Notes.undo')(
				(id: NoteId) =>
					pipe(
						madeBy(id),
						sql.withTransaction,
						runs.exclusive,
						asNotesError,
						Effect.flatMap(
							Option.match({
								onNone: () => Effect.void,
								onSome: made => purge(made.id, note => Equal.equals(note.savedAgainAs, made.savedAgainAs))
							})
						)
					),
				withReactivity
			)
		}
	})
}) {
	static readonly migrations = Effect.context<NoteFiles>().pipe(
		Effect.flatMap(migrations),
		Layer.effectDiscard,
		Layer.provide([NodeServices.layer, Digest.layerWebCrypto])
	)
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
