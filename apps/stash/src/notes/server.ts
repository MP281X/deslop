import {
	Array,
	ByteSize,
	Context,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	Option,
	Path,
	Predicate,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import {Owner} from '@deslop/runtime/server/owner'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import {answered} from '@deslop/runtime/shared/spans'

import {newNote} from './changes.ts'
import {Capture, Image, Note, NotesError} from './contract.ts'
import type {FileType, NoteId} from './contract.ts'
import {migrations} from './migrations.ts'
import {WHOLE, pictureFiles} from './pictures.ts'
import type {Asked} from './pictures.ts'
import {Runs} from './runs.ts'
import {captureKey, captureUrl, imageKey, targetKey} from './shared.ts'
import {asNotesError, noteWrites} from './writes.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly notes: never
	}
}

export const missing = answered(NotesError.make({message: 'No note has this id; find its id with search_notes.'}))

// oxlint-disable-next-line repository/format-figure -- a sentence the server answers, not a figure a page draws
const tooLarge = answered(NotesError.make({message: 'The photo is larger than 20 MB.', reason: Option.some('Invalid')}))

const removed = answered(
	NotesError.make({message: 'This note was deleted after it was saved.', reason: Option.some('Removed')})
)

export class Notes extends Context.Service<Notes>()('@deslop/stash/notes/server/Notes', {
	make: Effect.fnUntraced(function* (directory: string) {
		const sql = yield* SqlClient.SqlClient
		const fs = yield* FileSystem.FileSystem
		const pictures = (yield* Path.Path).join(directory, 'pictures')
		yield* asNotesError(fs.makeDirectory(pictures, {mode: 0o700, recursive: true}))
		const files = yield* asNotesError(pictureFiles(sql, pictures))
		const publication = yield* keyedLock<NoteId>()
		const runs = yield* Runs
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)

		const writes = yield* noteWrites(sql, runs, files.rows)
		// The note a resent capture became, without reading it again; one deleted since is refused.
		const replay = Effect.fnUntraced(function* (id: NoteId) {
			const found = yield* writes.retired(id)
			if (Option.exists(found, row => Option.isNone(row.into))) return yield* removed
			return Option.flatMap(found, Struct.get('into'))
		})

		// The note a capture resends by its id, or repeats by what it is.
		const findSaved = Effect.fnUntraced(function* (id: NoteId, identity: string) {
			const resent = yield* writes.findNote(id)
			return yield* Option.isSome(resent) ? Effect.succeed(resent) : writes.findNamed(identity)
		})

		const digest = yield* Digest.Digest

		const receive = Effect.fnUntraced(function* (input: {
			body: Stream.Stream<Uint8Array, unknown>
			id: NoteId
			type: FileType
		}) {
			const bytes = yield* input.body.pipe(
				Stream.mapError(cause =>
					answered(NotesError.make({cause: Option.some(cause), message: 'The upload broke off.'}))
				),
				Stream.limitBytes(ByteSize.bytes(20_000_000), () => Stream.fail(tooLarge)),
				Stream.mkUint8Array,
				Effect.withSpan('Notes.receiveUpload')
			)
			// The same photo shared again is the same bytes; one encoded again is not recognised.
			const identity = imageKey(yield* asNotesError(digest.digestHex(Digest.sha256, bytes)))
			// Shown from the start, also while the read waits or fails.
			const shown = yield* asNotesError(files.stage(input.id, [Image.make({bytes, type: input.type})]))
			return yield* pipe(
				Effect.gen(function* () {
					// Removal holds the same permit, so an upload either lands before it or finds its id retired.
					const prior = Option.getOrUndefined(yield* replay(input.id))
					if (Predicate.isNotUndefined(prior)) return {id: prior, inserted: false}
					const found = Option.getOrUndefined(yield* findSaved(input.id, identity))
					// The same photo again brings no words, so the note it repeats has nothing new to read.
					if (Predicate.isNotUndefined(found)) {
						// Retired into the note it repeats, its id is refused as deleted once that note is.
						if (found.id !== input.id) yield* writes.retire({id: input.id, mergedInto: Option.some(found.id)})
						return {id: found.id, inserted: false}
					}
					const note = newNote({id: input.id, text: ''}, Option.none(), Option.some(input.type))
					yield* writes.insertNote(note, identity)
					yield* files.rows.replace(note, shown)
					return {id: input.id, inserted: true}
				}),
				sql.withTransaction,
				stored => publication(input.id, stored),
				asNotesError
			)
		})

		// Publish only complete folders. The committed row is the pointer, even after a crash.
		const publish = Effect.fnUntraced(function* (
			id: NoteId,
			images: readonly Image[],
			write: (staged: Effect.Success<ReturnType<typeof files.stage>>) => ReturnType<typeof writes.read>
		) {
			const staged = yield* asNotesError(files.stage(id, images))
			const replaced = yield* publication(id, write(staged))
			yield* Effect.transposeOption(Option.map(replaced, files.discard))
		}, Effect.scoped)

		// The note, or the failure of an id no note has.
		function get(id: NoteId) {
			return writes.findNote(id).pipe(
				Effect.flatMap(Effect.fromOption(() => missing)),
				Effect.map(note => Note.make(Struct.pick(note, Struct.keys(Note.fields))))
			)
		}

		return {
			capture: Effect.fn('Notes.capture')(function* (input: Capture) {
				const text = String.trim(input.text)
				if (String.isEmpty(text)) {
					return yield* answered(NotesError.make({message: 'Nothing to save.', reason: Option.some('Invalid')}))
				}
				const capture = Capture.make({id: input.id, text})
				const url = Option.fromUndefinedOr(captureUrl(text))
				// The note and the work of organizing it commit together, so a request that ends early still leaves it to a worker.
				return yield* pipe(
					Effect.gen(function* () {
						const replayed = Option.getOrUndefined(yield* replay(input.id))
						if (Predicate.isNotUndefined(replayed)) return {changed: false, id: replayed}
						const identity = captureKey(text)
						const found = Option.getOrUndefined(yield* findSaved(input.id, identity))
						if (Predicate.isUndefined(found)) {
							yield* writes.insertNote(newNote(capture, url, Option.none()), identity)
							return {changed: true, id: input.id}
						}
						const changed = yield* writes.share(found, capture)
						if (found.id !== input.id) yield* writes.retire({id: input.id, mergedInto: Option.some(found.id)})
						return {changed, id: found.id}
					}),
					sql.withTransaction,
					asNotesError
				)
			}, withReactivity),
			captureFile: Effect.fn('Notes.captureFile')(function* (input: Parameters<typeof receive>[0]) {
				// A resend of a kept upload answers with its note and a deleted one as deleted, without reading the body again.
				const prior = Option.getOrUndefined(yield* asNotesError(replay(input.id)))
				if (Predicate.isNotUndefined(prior)) return {id: prior, inserted: false}
				if (Option.isSome(yield* writes.findNote(input.id))) return {id: input.id, inserted: false}
				return yield* Effect.scoped(receive(input))
			}, withReactivity),
			entitle: Effect.fn('Notes.entitle')(writes.entitle, withReactivity),
			fail: writes.fail,
			findNote: writes.findNote,
			// The note with an id, or the one it joined.
			follow: Effect.fn('Notes.follow')(function* (id: NoteId) {
				const found = yield* writes.findNote(id)
				if (Option.isSome(found)) return found
				const into = Option.flatMap(yield* asNotesError(writes.retired(id)), Struct.get('into'))
				return Option.flatten(yield* Effect.transposeOption(Option.map(into, writes.findNote)))
			}),
			get,
			illustrate: Effect.fn('Notes.illustrate')(
				(note: Note, images: readonly Image[]) => publish(note.id, images, staged => writes.illustrate(note, staged)),
				withReactivity
			),
			// The note a link is saved as.
			named: Effect.fn('Notes.named')((link: string) => asNotesError(writes.findNamed(captureKey(link)))),
			picture: Effect.fn('Notes.picture')((id: NoteId, position: number, asked: Asked = WHOLE) =>
				asNotesError(files.read({noteId: id, position}, asked, effect => publication(id, effect)))
			),
			positions: Effect.fn('Notes.positions')((id: NoteId) =>
				Effect.map(asNotesError(files.listPictures(id)), Array.map(Struct.get('position')))
			),
			read: Effect.fn('Notes.read')(
				(
					id: NoteId,
					input: Omit<Parameters<typeof writes.read>[1], 'pictures'> & {readonly pictures: readonly Image[]}
				) => publish(id, input.pictures, staged => writes.read(id, {...input, pictures: staged})),
				withReactivity
			),
			// Deletes a note and its files for good, retiring its id so queued resends do not bring it back, also for a share deleted while it was on its way; one already gone fails.
			remove: Effect.fn('Notes.remove')(
				function* (id: NoteId) {
					const gone = yield* pipe(
						Effect.gen(function* () {
							if (Option.isNone(yield* writes.findNote(id))) {
								if (Option.isSome(yield* writes.retired(id))) {
									return yield* answered(NotesError.make({message: 'It was already gone.'}))
								}
								yield* writes.retire({id, mergedInto: Option.none()})
								return {folder: Option.none(), run: Option.none()}
							}
							const first = yield* files.rows.picture({noteId: id, position: 0})
							yield* writes.remove(id)
							return {folder: Option.map(first, Struct.get('folder')), run: yield* runs.cancel(id)}
						}),
						sql.withTransaction,
						asNotesError
					)
					// The run writes the note's files, so they go once it ended; the note is gone by then, and a file left behind goes at the next start.
					yield* Effect.transposeOption(Option.map(gone.run, Fiber.await))
					yield* publication(id, Effect.transposeOption(Option.map(gone.folder, files.discard)))
				},
				withReactivity,
				Effect.uninterruptible
			),
			// A note whose read failed is read again; any other is left as it is.
			retry: Effect.fn('Notes.retry')(function* (id: NoteId, options: {readonly counted?: boolean} = {}) {
				const counted = options.counted ?? false
				if (!counted) yield* get(id)
				yield* pipe(writes.retry(id, {counted}), sql.withTransaction, asNotesError)
			}, withReactivity),
			// Names a note by what its link led to, so every other link to that post finds it, and says whether the note still stands: a new one whose post is saved already joins that note, while one read before, or saved before posts had one name, stays.
			settle: Effect.fn('Notes.settle')(
				function* (id: NoteId, target: string) {
					const identity = Option.getOrUndefined(targetKey(target))
					if (Predicate.isUndefined(identity)) return true
					const joined = yield* pipe(
						Effect.gen(function* () {
							const note = Option.getOrUndefined(yield* writes.findNote(id))
							if (Predicate.isUndefined(note)) return Option.none()
							if (Option.isNone(note.document)) {
								yield* writes.forgetTargets({id, own: captureKey(note.text), target: identity})
							}
							const holder = Option.getOrUndefined(yield* writes.findNamed(identity))
							if (Predicate.isUndefined(holder) || note.standsAlone || Option.isSome(note.document)) {
								yield* writes.nameNote({identity, noteId: id})
								return Option.none()
							}
							if (holder.id === id) return Option.none()
							const first = yield* files.rows.picture({noteId: id, position: 0})
							yield* writes.join(note, holder)
							return Option.some(Option.map(first, Struct.get('folder')))
						}),
						sql.withTransaction,
						asNotesError
					)
					// What an earlier try showed goes with it.
					yield* publication(id, Effect.transposeOption(Option.map(Option.flatten(joined), files.discard)))
					return Option.isNone(joined)
				},
				withReactivity,
				Effect.uninterruptible
			),
			tags: asNotesError(writes.listTags()),
			tiles: Stream.fromQueue(files.tiles),
			undrawn: asNotesError(files.undrawn)
		}
	})
}) {
	static readonly migrations = layerMigrations('notes_migrations', migrations)

	static readonly layer = (directory: string) =>
		Layer.effect(this, this.make(directory)).pipe(Layer.provide(this.migrations), Layer.provide(Digest.layerWebCrypto))
}

export const layerNotes = Layer.unwrap(Owner.useSync(owner => Notes.layer(owner.directory)))
