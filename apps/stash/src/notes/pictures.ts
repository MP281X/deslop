import type {PlatformError} from 'effect'
import {Array, Effect, FileSystem, HashSet, Option, Path, Schema, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {answered} from '@deslop/runtime/shared/spans'

import {Folder, Image, ImageType, NoteId, NotePicture, NotesError} from './contract.ts'
import type {Note} from './contract.ts'
import {shapeOf} from './shape.ts'

import type {MediaError} from '#media/contract.ts'

export class Stored extends Schema.Class<Stored, {readonly brand: unique symbol}>('stash/Stored')({
	folder: Folder,
	type: ImageType
}) {}

export type Staged = {
	readonly fingerprint: string
	readonly folder: string
	readonly shapes: readonly Option.Option<number>[]
	readonly types: Array.NonEmptyReadonlyArray<ImageType>
}

export function pictureRows(sql: SqlClient.SqlClient) {
	const picture = SqlSchema.findOneOption({
		Request: Schema.Struct({noteId: NoteId, position: Schema.Int}),
		Result: Stored,
		execute: key => sql`SELECT coalesce(folder, noteId) AS folder, type FROM note_pictures
			WHERE noteId = ${key.noteId} AND position = ${key.position}`
	})
	const insert = SqlSchema.void({
		Request: Schema.NonEmptyArray(NotePicture.insert),
		execute: rows => sql`INSERT INTO ${sql(NotePicture.table)} ${sql.insert(rows)}`
	})

	return {
		picture,
		replace: Effect.fnUntraced(function* (
			note: {readonly id: NoteId; readonly source: Note['source']},
			input: Option.Option<Staged>
		) {
			const previous = yield* picture({noteId: note.id, position: 0})
			const next = pipe(
				input,
				Option.map(Struct.get('fingerprint')),
				Option.filter(() => note.source === 'TikTok')
			)
			yield* sql`DELETE FROM note_pictures WHERE noteId = ${note.id}`
			for (const staged of Option.toArray(input)) {
				yield* insert(
					Array.map(staged.types, (type, position) => ({
						fingerprint: position === 0 ? next : Option.none(),
						folder: Option.some(staged.folder),
						noteId: note.id,
						position,
						shape: Option.flatten(Array.get(staged.shapes, position)),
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

export const pictureFiles = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, directory: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest

	// Every folder any picture names, not only the first's, so a damaged first one never costs the rest.
	const folders = HashSet.fromIterable(
		Array.map(yield* sql`SELECT DISTINCT coalesce(folder, noteId) AS folder FROM note_pictures`, row => row['folder'])
	)
	// This runs before any note is read again.
	yield* pipe(
		yield* fs.readDirectory(directory),
		Array.filter(name => !HashSet.has(folders, name)),
		// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- A failed cleanup must stop startup before reads resume against a partially swept store.
		Effect.forEach(name => fs.remove(path.join(directory, name), {force: true, recursive: true}), {
			concurrency: 4,
			discard: true
		})
	)

	// The pictures a tile may show that were saved before their shape was kept.
	const plain = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({folder: Folder, noteId: NoteId, position: Schema.Int}),
		execute: () =>
			sql`SELECT noteId, position, coalesce(folder, noteId) AS folder FROM note_pictures WHERE shape IS NULL AND position < 2`
	})()
	yield* Effect.forEach(
		plain,
		Effect.fnUntraced(
			function* (row) {
				const bytes = yield* fs.readFile(path.join(directory, row.folder, `${row.position}`))
				const shape = yield* Effect.fromOption(shapeOf(bytes), () =>
					NotesError.make({message: 'Its header says no size.'})
				)
				yield* sql`UPDATE note_pictures SET shape = ${shape} WHERE noteId = ${row.noteId} AND position = ${row.position}`
			},
			Effect.ignore({log: 'Warn', message: 'A picture without a shape stands square'})
		),
		{concurrency: 4, discard: true}
	).pipe(sql.withTransaction, Effect.withSpan('Pictures.measure', {attributes: {'pictures.count': plain.length}}))

	function discard(folder: string) {
		return Effect.ignore(fs.remove(path.join(directory, folder), {force: true, recursive: true}), {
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
				Effect.fromOption(() => answered(NotesError.make({message: 'This note has no such picture.'})))
			)
			const file = path.join(directory, kept.folder, `${position}`)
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
				Effect.map(fs.makeTempDirectory({directory, prefix: '.read-'}), path.basename),
				made =>
					owner(made).pipe(
						Effect.flatMap(Option.match({onNone: () => discard(made), onSome: () => Effect.void})),
						Effect.ignore({log: 'Warn', message: 'A picture folder that may be unused stays until the next start'})
					)
			)
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The folder is committed as a unit, and goes with its scope on any failed write.
			yield* Effect.forEach(
				input,
				(image, position) => fs.writeFile(path.join(directory, folder, `${position}`), image.bytes, {mode: 0o600}),
				{concurrency: 4, discard: true}
			)
			return Option.some<Staged>({
				fingerprint: yield* digest.digestHex(Digest.sha256, Array.headNonEmpty(input).bytes),
				folder,
				shapes: Array.map(input, image => shapeOf(image.bytes)),
				types: Array.map(input, Struct.get('type'))
			})
		})
	}
})
