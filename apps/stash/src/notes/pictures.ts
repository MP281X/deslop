import {Array, Effect, Equal, FileSystem, HashSet, Option, Path, Schema, String, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {CoverRevision, Image, ImageType, Note, NoteId, NotePicture, NotesError} from './contract.ts'
import {coverName} from './cover.ts'
import {HEADER_BYTES, pictureSize} from './sizes.ts'

// Old documents own their note id's directory. New ones own a fresh directory per read.
export type Folder = typeof Folder.Type
export const Folder = Schema.String.check(Schema.isPattern(/^(?:[a-fA-F0-9-]+|\.read-[a-zA-Z0-9]+)$/u))
export class Stored extends Schema.Class<Stored, {readonly brand: unique symbol}>('stash/Stored')({
	fingerprint: Schema.OptionFromNullOr(Schema.String),
	folder: Folder,
	type: ImageType
}) {}

export type Staged = {
	readonly fingerprint: string
	readonly folder: string
	readonly types: Array.NonEmptyReadonlyArray<ImageType>
}

export function pictureRows(sql: SqlClient.SqlClient) {
	const picture = SqlSchema.findOneOption({
		Request: Schema.Struct({noteId: NoteId, position: Schema.Int}),
		Result: Stored,
		execute: key => sql`SELECT coalesce(folder, noteId) AS folder, fingerprint, type FROM note_pictures
			WHERE noteId = ${key.noteId} AND position = ${key.position}`
	})
	// Every picture of a note, each by its place in the document.
	const pictures = SqlSchema.findAll({
		Request: NoteId,
		Result: Schema.Struct({...Stored.fields, position: Schema.Int}),
		execute: noteId => sql`SELECT coalesce(folder, noteId) AS folder, fingerprint, type, position FROM note_pictures
			WHERE noteId = ${noteId}`
	})
	// A picture of a note still saved, as a reader asks for it.
	const shown = SqlSchema.findOneOption({
		Request: Schema.Struct({noteId: NoteId, position: Schema.Int}),
		Result: Stored,
		execute: key => sql`SELECT coalesce(folder, noteId) AS folder, fingerprint, type FROM note_pictures
			WHERE noteId = ${key.noteId} AND position = ${key.position} 
			AND EXISTS (SELECT 1 FROM saved_notes WHERE id = ${key.noteId})`
	})
	const insert = SqlSchema.void({
		Request: Schema.NonEmptyArray(Schema.Struct({...Stored.fields, noteId: NoteId, position: Schema.Int})),
		execute: rows => sql`INSERT INTO ${sql(NotePicture.table)} ${sql.insert(rows)}`
	})

	// A repeated first slide changes which image the other posts show too.
	function refreshPeers(id: NoteId, fingerprint: Option.Option<string>) {
		return Option.match(fingerprint, {
			onNone: () => Effect.void,
			onSome: hash => sql`UPDATE note_changes SET version = (SELECT max(version) + 1 FROM note_changes)
				WHERE id IN (SELECT noteId FROM note_pictures WHERE fingerprint = ${hash} AND noteId != ${id})`
		})
	}

	return {
		picture,
		pictures,
		refreshPeers,
		replace: Effect.fnUntraced(function* (note: Note, input: Option.Option<Staged>) {
			const previous = yield* picture({noteId: note.id, position: 0})
			const old = Option.flatMap(previous, Struct.get('fingerprint'))
			const next = pipe(
				input,
				Option.map(Struct.get('fingerprint')),
				Option.filter(() => note.source === 'TikTok')
			)
			if (!Equal.equals(old, next)) {
				yield* refreshPeers(note.id, old)
				yield* refreshPeers(note.id, next)
			}
			yield* sql`DELETE FROM note_pictures WHERE noteId = ${note.id}`
			for (const staged of Option.toArray(input)) {
				yield* insert(
					Array.map(staged.types, (type, position) => ({
						fingerprint: position === 0 ? next : Option.none<string>(),
						folder: staged.folder,
						noteId: note.id,
						position,
						type
					}))
				)
			}
			return Option.map(previous, Struct.get('folder'))
		}),
		shown
	}
}

export const pictureFiles = Effect.fn('Notes.pictureFiles')(function* (
	sql: SqlClient.SqlClient,
	directories: {images: string; pictures: string; root: string}
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest

	// A deleted note keeps its files while Undo can bring it back. One row that cannot be read must not stop the start, but which files are its own is then unknown.
	const ownerRows = yield* sql`SELECT id, file, coverRevision FROM notes`
	const Owner = Schema.Struct({
		coverRevision: Schema.OptionFromNullOr(CoverRevision),
		file: Schema.OptionFromNullOr(Schema.String),
		id: NoteId
	})
	const owners = Array.getSomes(Array.map(ownerRows, row => Schema.decodeUnknownOption(Owner)(row)))
	const documentRows = yield* sql`SELECT coalesce(folder, noteId) AS folder, noteId,
		(source = 'TikTok' AND fingerprint IS NULL) AS hash
		FROM note_pictures JOIN notes ON notes.id = note_pictures.noteId WHERE position = 0`
	const Document = Schema.Struct({folder: Folder, hash: Schema.Int, noteId: NoteId})
	const documents = Array.getSomes(Array.map(documentRows, row => Schema.decodeUnknownOption(Document)(row)))
	const covers = HashSet.fromIterable(
		Array.flatMap(owners, owner => [
			...Array.fromOption(Option.map(owner.coverRevision, revision => coverName(owner.id, revision))),
			...Array.fromOption(Option.liftPredicate<string>(owner.id, () => Option.isSome(owner.file)))
		])
	)
	// Every folder any picture names, not only the first's, so a damaged first one never costs the rest.
	const kept = HashSet.fromIterable(
		Array.map(yield* sql`SELECT DISTINCT coalesce(folder, noteId) AS folder FROM note_pictures`, row => row['folder'])
	)
	const sweep = Effect.fnUntraced(function* (folder: string, keep: (name: string) => boolean) {
		yield* pipe(
			yield* fs.readDirectory(folder),
			Array.filter(name => !keep(name)),
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- A failed cleanup must stop startup before saved workflows resume against a partially swept store.
			Effect.forEach(name => fs.remove(path.join(folder, name), {force: true, recursive: true}), {
				concurrency: 4,
				discard: true
			})
		)
	})
	// This runs before the workflow layer starts, including its automatic resumes.
	if (owners.length === ownerRows.length && documents.length === documentRows.length) {
		yield* sweep(directories.images, name => HashSet.has(covers, name))
		yield* sweep(directories.pictures, name => HashSet.has(kept, name))
	} else {
		yield* Effect.logWarning('A saved note could not be read, so unused files stay until it can')
	}
	yield* sweep(directories.root, name => !String.startsWith(name, 'upload-') && name !== 'files')
	for (const document of Array.filter(documents, row => row.hash !== 0)) {
		yield* fs.readFile(path.join(directories.pictures, document.folder, '0')).pipe(
			Effect.flatMap(bytes => digest.digestHex(Digest.sha256, bytes)),
			Effect.flatMap(
				hash => sql`UPDATE note_pictures SET fingerprint = ${hash} WHERE noteId = ${document.noteId} AND position = 0`
			),
			Effect.ignore({log: 'Warn', message: 'A saved first slide could not be checked'})
		)
	}

	function discard(folder: string) {
		return Effect.ignore(fs.remove(path.join(directories.pictures, folder), {force: true, recursive: true}), {
			log: 'Warn',
			message: 'An unused picture folder stays until the next start'
		})
	}
	return {
		discard,
		// A hard link keeps the original preview through later reads, even if a signed picture URL expires.
		preview: Effect.fnUntraced(function* (note: Note, input: Option.Option<Staged>) {
			if (Option.isSome(note.coverRevision) || Option.isNone(input)) return note
			const destination = path.join(directories.images, coverName(note.id, input.value.fingerprint))
			if (!(yield* fs.exists(destination))) {
				yield* fs.link(path.join(directories.pictures, input.value.folder, '0'), destination)
			}
			return Note.make({
				...Struct.pick(note, Struct.keys(Note.fields)),
				coverRevision: Option.some(input.value.fingerprint),
				image: Option.some(Array.headNonEmpty(input.value.types))
			})
		}),
		// A late request must never cache new bytes under the discarded read's revision.
		read: Effect.fnUntraced(function* (row: Option.Option<Stored>, position: number, revision: Option.Option<string>) {
			if (Option.isNone(row) || (Option.isSome(revision) && !Option.contains(revision, row.value.folder))) {
				return yield* NotesError.make({message: 'This note has no such picture.', reason: Option.none()})
			}
			return Image.make({
				bytes: yield* fs.readFile(path.join(directories.pictures, row.value.folder, `${position}`)),
				type: row.value.type
			})
		}),
		// A picture's shape from its first bytes, by its file under the pictures, as `folder/position`; none when it is missing or of a kind not read here.
		size: (name: string) =>
			Effect.scoped(
				Effect.flatMap(fs.open(path.join(directories.pictures, name)), file => file.readAlloc(HEADER_BYTES))
			).pipe(
				// A picture without a readable header is drawn at its own shape once it loads.
				Effect.option,
				Effect.map(read => Option.flatMap(Option.flatten(read), pictureSize))
			),
		stage: Effect.fnUntraced(function* (input: readonly Image[]) {
			if (!Array.isReadonlyArrayNonEmpty(input)) return Option.none<Staged>()
			const directory = yield* fs.makeTempDirectory({directory: directories.pictures, prefix: '.read-'})
			const folder = path.basename(directory)
			yield* pipe(
				input,
				// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The staged directory is committed as a unit and discarded on any failed write.
				Effect.forEach(
					(image, position) => fs.writeFile(path.join(directory, `${position}`), image.bytes, {mode: 0o600}),
					{concurrency: 4, discard: true}
				),
				Effect.onError(() => discard(folder))
			)
			return Option.some<Staged>({
				fingerprint: yield* digest.digestHex(Digest.sha256, Array.headNonEmpty(input).bytes),
				folder,
				types: Array.map(input, Struct.get('type'))
			})
		})
	}
})
