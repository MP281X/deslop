import type {PlatformError} from 'effect'
import {Array, Effect, Equal, FileSystem, HashSet, Option, Path, Schema, String, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {Image, ImageType, NoteId, NotePicture, NotesError} from './contract.ts'
import type {Note} from './contract.ts'

import type {MediaError} from '#media/contract.ts'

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
		replace: Effect.fnUntraced(function* (
			note: {readonly id: NoteId; readonly source: Note['source']},
			input: Option.Option<Staged>
		) {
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
		})
	}
}

// Which small copy of a picture: the one a wall's tile draws, or the thumbnail in an agent's row.
export type Drawing = typeof Drawing.Type
export const Drawing = Schema.Literals(['row', 'wall'])

// How a picture is asked for: the read it should be from, and how to draw it small where a tile or a row asks.
export type Asked = {
	readonly draw: Option.Option<{
		readonly as: Drawing
		readonly make: (picture: Image) => Effect.Effect<Uint8Array, MediaError>
	}>
	readonly revision: Option.Option<string>
}

// The picture as it was kept, whichever read it is from.
export const WHOLE: Asked = {draw: Option.none(), revision: Option.none()}

export const pictureFiles = Effect.fn('Notes.pictureFiles')(function* (
	sql: SqlClient.SqlClient,
	directories: {images: string; pictures: string; root: string}
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest

	// One row that cannot be read must not stop the start, but which files are its own is then unknown.
	const ownerRows = yield* sql`SELECT id, file FROM notes`
	const Owner = Schema.Struct({file: Schema.OptionFromNullOr(Schema.String), id: NoteId})
	const owners = Array.getSomes(Array.map(ownerRows, row => Schema.decodeUnknownOption(Owner)(row)))
	const documentRows = yield* sql`SELECT coalesce(folder, noteId) AS folder, noteId,
		(source = 'TikTok' AND fingerprint IS NULL) AS hash
		FROM note_pictures JOIN notes ON notes.id = note_pictures.noteId WHERE position = 0`
	const Document = Schema.Struct({folder: Folder, hash: Schema.Int, noteId: NoteId})
	const documents = Array.getSomes(Array.map(documentRows, row => Schema.decodeUnknownOption(Document)(row)))
	const photos = HashSet.fromIterable<string>(
		pipe(
			owners,
			Array.filter(owner => Option.isSome(owner.file)),
			Array.map(Struct.get('id'))
		)
	)
	// Every folder any picture names, not only the first's, so a damaged first one never costs the rest.
	const folders = HashSet.fromIterable(
		Array.map(yield* sql`SELECT DISTINCT coalesce(folder, noteId) AS folder FROM note_pictures`, row => row['folder'])
	)
	const sweep = Effect.fnUntraced(function* (folder: string, keep: (name: string) => boolean) {
		yield* pipe(
			yield* fs.readDirectory(folder),
			Array.filter(name => !keep(name)),
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- A failed cleanup must stop startup before reads resume against a partially swept store.
			Effect.forEach(name => fs.remove(path.join(folder, name), {force: true, recursive: true}), {
				concurrency: 4,
				discard: true
			})
		)
	})
	// This runs before any note is read again.
	if (owners.length === ownerRows.length && documents.length === documentRows.length) {
		yield* sweep(directories.images, name => HashSet.has(photos, name))
		yield* sweep(directories.pictures, name => HashSet.has(folders, name))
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
	const owner = SqlSchema.findOneOption({
		Request: Folder,
		Result: Schema.Struct({noteId: NoteId}),
		execute: folder => sql`SELECT noteId FROM note_pictures WHERE folder = ${folder} LIMIT 1`
	})
	// The small copy a tile or a row draws, made once beside its picture and gone with it.
	const small = Effect.fnUntraced(function* (
		file: string,
		make: Effect.Effect<Uint8Array, MediaError | PlatformError.PlatformError>
	) {
		const drawn = yield* Effect.option(fs.readFile(file))
		if (Option.isSome(drawn)) return drawn.value
		const bytes = yield* make
		yield* fs.writeFile(`${file}-part`, bytes, {mode: 0o600})
		yield* fs.rename(`${file}-part`, file)
		return bytes
	})

	return {
		discard,
		// A late request must never cache new bytes under the discarded read's revision.
		read: Effect.fnUntraced(function* (row: Option.Option<Stored>, position: number, asked: Asked) {
			const kept = yield* pipe(
				row,
				Option.filter(found => Option.isNone(asked.revision) || Option.contains(asked.revision, found.folder)),
				Effect.fromOption(() => NotesError.make({message: 'This note has no such picture.', reason: Option.none()}))
			)
			const file = path.join(directories.pictures, kept.folder, `${position}`)
			const whole = Effect.map(fs.readFile(file), bytes => Image.make({bytes, type: kept.type}))
			const shown = Effect.map(whole, image => ({image, small: false}))
			if (Option.isNone(asked.draw)) return yield* shown
			return yield* pipe(
				small(`${file}-${asked.draw.value.as}`, Effect.flatMap(whole, asked.draw.value.make)),
				Effect.map(bytes => ({image: Image.make({bytes, type: 'image/webp'}), small: true})),
				// One that cannot be drawn small is shown whole.
				Effect.catch(error => Effect.andThen(Effect.logWarning('A picture could not be drawn small', error), shown))
			)
		}),
		// The pictures of a read not saved yet. Their folder goes with the scope unless a note's committed row names it by then.
		stage: Effect.fnUntraced(function* (input: readonly Image[]) {
			if (!Array.isReadonlyArrayNonEmpty(input)) return Option.none<Staged>()
			const folder = yield* Effect.acquireRelease(
				Effect.map(fs.makeTempDirectory({directory: directories.pictures, prefix: '.read-'}), path.basename),
				made =>
					owner(made).pipe(
						Effect.flatMap(Option.match({onNone: () => discard(made), onSome: () => Effect.void})),
						Effect.ignore({log: 'Warn', message: 'A picture folder that may be unused stays until the next start'})
					)
			)
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The folder is committed as a unit, and goes with its scope on any failed write.
			yield* Effect.forEach(
				input,
				(image, position) =>
					fs.writeFile(path.join(directories.pictures, folder, `${position}`), image.bytes, {mode: 0o600}),
				{concurrency: 4, discard: true}
			)
			return Option.some<Staged>({
				fingerprint: yield* digest.digestHex(Digest.sha256, Array.headNonEmpty(input).bytes),
				folder,
				types: Array.map(input, Struct.get('type'))
			})
		})
	}
})
