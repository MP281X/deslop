import {
	Array,
	Boolean,
	Effect,
	Equal,
	FileSystem,
	Function,
	HashSet,
	Number,
	Option,
	Path,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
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
		// Where a note's pictures stand, in order.
		list: SqlSchema.findAll({
			Request: NoteId,
			Result: Schema.Struct({position: Schema.Int}),
			execute: noteId => sql`SELECT position FROM note_pictures WHERE noteId = ${noteId} ORDER BY position`
		}),
		// The shapes of pictures saved before theirs was kept.
		measure: (noteId: NoteId, shapes: readonly Option.Option<number>[]) =>
			Effect.forEach(
				shapes,
				(shape, position) => sql`UPDATE note_pictures SET shape = ${Option.getOrElse(shape, Function.constant(0))}
					WHERE noteId = ${noteId} AND position = ${position} AND shape IS NULL`,
				{concurrency: 1, discard: true}
			),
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
			// What goes with it, unless these joined it.
			return pipe(
				previous,
				Option.map(Struct.get('folder')),
				Option.filter(folder => !Option.exists(input, staged => staged.folder === folder))
			)
		})
	}
}

// Which small copy of a picture: the one a wall's tile draws, or the thumbnail in an agent's row. It names the file, so a copy of another size takes another name, and every tile is then drawn again before it is asked for.
export type Drawing = typeof Drawing.Type
export const Drawing = Schema.Literals(['row', 'wall'])

// The small copy beside its picture.
function smallOf(file: string, as: Drawing) {
	return `${file}-${as}`
}

export type Draw = {readonly as: Drawing; readonly make: (picture: Image) => Effect.Effect<Uint8Array, MediaError>}

// How a picture is asked for: the read it should be from, and how to draw it small where a tile or a row asks.
export type Asked = {readonly draw: Option.Option<Draw>; readonly revision: Option.Option<string>}

export type PictureKey = {readonly noteId: NoteId; readonly position: number}
export type Hold = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>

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
	yield* pipe(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({folder: Folder, noteId: NoteId, position: Schema.Int}),
			execute: () =>
				sql`SELECT noteId, position, coalesce(folder, noteId) AS folder FROM note_pictures WHERE shape IS NULL AND position < 2`
		})(),
		Effect.forEach(
			row =>
				Effect.map(Effect.option(fs.readFile(path.join(directory, row.folder, `${row.position}`))), bytes => ({
					...row,
					shape: pipe(bytes, Option.flatMap(shapeOf), Option.getOrElse(Function.constant(0)))
				})),
			{concurrency: 4}
		),
		Effect.tap(rows => Effect.annotateCurrentSpan({'pictures.count': rows.length})),
		Effect.flatMap(rows =>
			pipe(
				rows,
				Effect.forEach(
					row =>
						sql`UPDATE note_pictures SET shape = ${row.shape} WHERE noteId = ${row.noteId} AND position = ${row.position}`,
					{concurrency: 1, discard: true}
				),
				sql.withTransaction
			)
		),
		Effect.withSpan('Pictures.measure')
	)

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
	const rows = pictureRows(sql)
	const drawing = yield* keyedLock<string>()
	function fileOf(stored: Pick<Stored, 'folder'>, key: PictureKey) {
		return path.join(directory, stored.folder, `${key.position}`)
	}
	// The picture as it was kept, or its small copy where one is asked for and drawn already.
	const find = Effect.fnUntraced(function* (key: PictureKey, asked: Asked) {
		const kept = yield* pipe(
			yield* rows.picture(key),
			Option.filter(found => Option.isNone(asked.revision) || Option.contains(asked.revision, found.folder)),
			Effect.fromOption(() => answered(NotesError.make({message: 'This note has no such picture.'})))
		)
		const file = fileOf(kept, key)
		const drawn = yield* asked.draw.pipe(
			Effect.fromOption,
			Effect.flatMap(draw => fs.readFile(smallOf(file, draw.as))),
			Effect.option
		)
		const image = Option.isSome(drawn)
			? Image.make({bytes: drawn.value, type: 'image/webp'})
			: Image.make({bytes: yield* fs.readFile(file), type: kept.type})
		return {file, shown: {image, small: Option.isSome(drawn)}}
	})
	// Keeps a small copy beside its picture, to go with it, unless the note was read again or deleted while it was drawn.
	const keep = Effect.fnUntraced(function* (key: PictureKey, file: string, as: Drawing, bytes: Uint8Array) {
		if (!Option.exists(yield* rows.picture(key), now => fileOf(now, key) === file)) return
		const small = smallOf(file, as)
		yield* fs.writeFile(`${small}-part`, bytes, {mode: 0o600})
		yield* fs.rename(`${small}-part`, small)
	})
	const drawSmall = Effect.fnUntraced(function* (key: PictureKey, asked: Asked, draw: Draw, hold: Hold) {
		const found = yield* hold(find(key, asked))
		if (found.shown.small) return found.shown
		return yield* draw.make(found.shown.image).pipe(
			Effect.tap(bytes => hold(keep(key, found.file, draw.as, bytes))),
			Effect.map(bytes => ({image: Image.make({bytes, type: 'image/webp'}), small: true})),
			// One that cannot be drawn small is shown whole.
			Effect.catch(error => Effect.as(Effect.logWarning('A picture could not be drawn small', error), found.shown))
		)
	})

	const listPictures = SqlSchema.findAll({
		Request: NoteId,
		Result: Schema.Struct({folder: Folder, position: Schema.Int}),
		execute: id =>
			sql`SELECT position, coalesce(folder, noteId) AS folder FROM note_pictures WHERE noteId = ${id} ORDER BY position`
	})
	// The pictures a note has where these start with them, so they can join its folder and one shown already keeps its address.
	const standing = Effect.fnUntraced(function* (noteId: NoteId, input: readonly Image[]) {
		const kept = yield* listPictures(noteId)
		return Equal.equals(
			yield* Effect.forEach(kept, row => Effect.option(fs.readFile(fileOf(row, {noteId, position: row.position}))), {
				concurrency: 4
			}),
			pipe(
				input,
				Array.take(kept.length),
				Array.map(image => Option.some(image.bytes))
			)
		)
			? kept
			: []
	})

	// Removes the pictures of a folder that no row of its note names, with their small copies.
	const trim = Effect.fnUntraced(function* (noteId: NoteId, folder: string) {
		const saved = (yield* listPictures(noteId)).length
		for (const name of yield* fs.readDirectory(path.join(directory, folder))) {
			if (
				Option.exists(Number.parse(Array.headNonEmpty(String.split(name, '-'))), Number.isGreaterThanOrEqualTo(saved))
			) {
				yield* fs.remove(path.join(directory, folder, name), {force: true})
			}
		}
	})

	const listTiles = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({folder: Folder, noteId: NoteId, position: Schema.Int}),
		// The second may stand for the first, where another note starts with the same one.
		execute: () => sql`SELECT noteId, position, coalesce(folder, noteId) AS folder
			FROM note_pictures JOIN notes ON notes.id = noteId
			WHERE position = 0 OR (position = 1 AND source = 'TikTok')
			ORDER BY notes.createdAt DESC`
	})

	return {
		discard,
		// `hold` keeps the note's folder from being replaced or removed while it is read or written, never while a small copy is drawn, which one request does for all that ask.
		read: Effect.fnUntraced(function* (key: PictureKey, asked: Asked, hold: Hold) {
			if (Option.isNone(asked.draw)) return (yield* hold(find(key, asked))).shown
			return yield* drawing(
				`${key.noteId}/${key.position}-${asked.draw.value.as}`,
				drawSmall(key, asked, asked.draw.value, hold)
			)
		}),
		// The pictures of a read not saved yet. What no committed row names by then goes with the scope.
		stage: Effect.fnUntraced(function* (noteId: NoteId, input: readonly Image[]) {
			if (!Array.isReadonlyArrayNonEmpty(input)) return Option.none<Staged>()
			const kept = yield* standing(noteId, input)
			const folder = yield* Array.isReadonlyArrayNonEmpty(kept)
				? Effect.acquireRelease(Effect.succeed<string>(Array.headNonEmpty(kept).folder), joined =>
						Effect.ignore(trim(noteId, joined), {
							log: 'Warn',
							message: 'A picture that may be unused stays with its note'
						})
					)
				: Effect.acquireRelease(Effect.map(fs.makeTempDirectory({directory, prefix: '.read-'}), path.basename), made =>
						owner(made).pipe(
							Effect.flatMap(Option.match({onNone: () => discard(made), onSome: () => Effect.void})),
							Effect.ignore({log: 'Warn', message: 'A picture folder that may be unused stays until the next start'})
						)
					)
			yield* pipe(
				input,
				Array.drop(kept.length),
				// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The folder is committed as a unit, and a new one goes with its scope on any failed write.
				Effect.forEach(
					(image, index) =>
						fs.writeFile(path.join(directory, folder, `${kept.length + index}`), image.bytes, {mode: 0o600}),
					{concurrency: 4, discard: true}
				)
			)
			return Option.some<Staged>({
				fingerprint: yield* digest.digestHex(Digest.sha256, Array.headNonEmpty(input).bytes),
				folder,
				shapes: Array.map(input, image => shapeOf(image.bytes)),
				types: Array.map(input, Struct.get('type'))
			})
		}),
		// The pictures a tile may show that have no small copy yet, the newest first.
		undrawn: Effect.flatMap(
			listTiles(),
			Effect.filter(row => Effect.map(fs.exists(smallOf(fileOf(row, row), 'wall')), Boolean.not), {concurrency: 4})
		)
	}
})
