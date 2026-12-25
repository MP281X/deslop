import type {PlatformError} from 'effect'
import {Array, Effect, FileSystem, HashSet, Number, Option, Path, Schema, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {answered} from '@deslop/runtime/shared/spans'

import {Folder, Image, ImageType, NoteId, NotePicture, NotesError} from './contract.ts'
import type {Note} from './contract.ts'

import type {MediaError} from '#media/contract.ts'

export type Dimensions = {readonly height: number; readonly width: number}

function u16(view: DataView, offset: number, little: boolean) {
	return offset + 2 <= view.byteLength ? view.getUint16(offset, little) : 0
}

function u32(view: DataView, offset: number, little: boolean) {
	return offset + 4 <= view.byteLength ? view.getUint32(offset, little) : 0
}

// EXIF orientation tags 5..8 turn a JPEG by a quarter turn, swapping width and height.
function jpegRotated(view: DataView, start: number, end: number) {
	if (start + 14 > end) return false
	if (u32(view, start, false) !== 0x45786966 || u16(view, start + 4, false) !== 0) return false
	const tiff = start + 6
	const order = u16(view, tiff, false)
	if (order !== 0x4949 && order !== 0x4d4d) return false
	const little = order === 0x4949
	const ifd = tiff + u32(view, tiff + 4, little)
	if (ifd + 2 > end) return false
	const count = u16(view, ifd, little)
	for (let index = 0; index < count; index++) {
		const entry = ifd + 2 + index * 12
		if (entry + 12 > end) return false
		if (u16(view, entry, little) === 0x0112) {
			const orientation = u16(view, entry + 8, little)
			return orientation >= 5 && orientation <= 8
		}
	}
	return false
}

function jpegSize(bytes: Uint8Array, view: DataView): Option.Option<Dimensions> {
	if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return Option.none()
	let rotated = false
	let offset = 2
	while (offset + 4 <= bytes.byteLength) {
		if (bytes[offset] !== 0xff) {
			offset += 1
			continue
		}
		while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1
		if (offset >= bytes.byteLength) return Option.none()
		const marker = bytes[offset] ?? 0
		offset += 1
		if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
		if (offset + 2 > bytes.byteLength) return Option.none()
		const length = view.getUint16(offset, false)
		if (length < 2 || offset + length > bytes.byteLength) return Option.none()
		if (marker === 0xe1 && jpegRotated(view, offset + 2, offset + length)) rotated = true
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
			if (length < 7) return Option.none()
			const height = view.getUint16(offset + 3, false)
			const width = view.getUint16(offset + 5, false)
			if (width <= 0 || height <= 0) return Option.none()
			return Option.some(rotated ? {height: width, width: height} : {height, width})
		}
		offset += length
	}
	return Option.none()
}

function webpSize(bytes: Uint8Array, view: DataView): Option.Option<Dimensions> {
	if (
		bytes.byteLength < 30 ||
		u32(view, 0, false) !== 0x52494646 ||
		u32(view, 8, false) !== 0x57454250
	) {
		return Option.none()
	}
	const chunk = u32(view, 12, false)
	if (chunk === 0x56503820) {
		const width = view.getUint16(26, true) & 0x3fff
		const height = view.getUint16(28, true) & 0x3fff
		return width > 0 && height > 0 ? Option.some({height, width}) : Option.none()
	}
	if (chunk === 0x5650384c) {
		const b0 = bytes[21] ?? 0
		const b1 = bytes[22] ?? 0
		const b2 = bytes[23] ?? 0
		const b3 = bytes[24] ?? 0
		const width = Number.increment(b0 | ((b1 & 0x3f) << 8))
		const height = Number.increment(((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10))
		return Option.some({height, width})
	}
	if (chunk === 0x56503858) {
		const width = Number.increment((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16))
		const height = Number.increment((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16))
		return Option.some({height, width})
	}
	return Option.none()
}

// Upright pixel dimensions read straight from a picture's header, with no subprocess.
export function imageSize(bytes: Uint8Array, type: ImageType): Option.Option<Dimensions> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	if (type === 'image/png') {
		if (
			bytes.byteLength < 24 ||
			u32(view, 0, false) !== 0x89504e47 ||
			u32(view, 4, false) !== 0x0d0a1a0a
		) {
			return Option.none()
		}
		const width = view.getUint32(16, false)
		const height = view.getUint32(20, false)
		return width > 0 && height > 0 ? Option.some({height, width}) : Option.none()
	}
	if (type === 'image/gif') {
		if (bytes.byteLength < 10 || u32(view, 0, false) !== 0x47494638) return Option.none()
		const width = view.getUint16(6, true)
		const height = view.getUint16(8, true)
		return width > 0 && height > 0 ? Option.some({height, width}) : Option.none()
	}
	if (type === 'image/webp') return webpSize(bytes, view)
	return jpegSize(bytes, view)
}

export class Stored extends Schema.Class<Stored, {readonly brand: unique symbol}>('stash/Stored')({
	folder: Folder,
	type: ImageType
}) {}

export type Staged = {
	readonly dimensions: readonly Option.Option<Dimensions>[]
	readonly fingerprint: string
	readonly folder: string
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
					Array.map(staged.types, (type, position) => {
						const size = Option.flatten(Array.get(staged.dimensions, position))
						return {
							fingerprint: position === 0 ? next : Option.none(),
							folder: Option.some(staged.folder),
							height: Option.map(size, Struct.get('height')),
							noteId: note.id,
							position,
							type,
							width: Option.map(size, Struct.get('width'))
						}
					})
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

	// Older saves had no stored dimensions: fill them once from the files already on disk.
	const unmeasured = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({folder: Schema.String, noteId: Schema.String, position: Schema.Int, type: ImageType}),
		execute: () =>
			sql`SELECT noteId, position, coalesce(folder, noteId) AS folder, type FROM note_pictures WHERE width IS NULL OR height IS NULL`
	})()
	if (Array.isReadonlyArrayNonEmpty(unmeasured)) {
		const measured = yield* Effect.forEach(
			unmeasured,
			row =>
				fs.readFile(path.join(directory, row.folder, `${row.position}`)).pipe(
					Effect.map(bytes =>
						Option.map(imageSize(bytes, row.type), size => ({...size, noteId: row.noteId, position: row.position}))
					),
					Effect.catch(error =>
						Effect.as(
							Effect.logWarning('A stored picture could not be measured', {error, noteId: row.noteId}),
							Option.none()
						)
					)
				),
			{concurrency: 8}
		)
		const updates = Array.getSomes(measured)
		if (Array.isReadonlyArrayNonEmpty(updates)) {
			yield* sql.withTransaction(
				Effect.forEach(
					updates,
					row =>
						sql`UPDATE note_pictures SET width = ${row.width}, height = ${row.height}
							WHERE noteId = ${row.noteId} AND position = ${row.position}`,
					{concurrency: 1, discard: true}
				)
			)
		}
	}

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
				dimensions: Array.map(input, image => imageSize(image.bytes, image.type)),
				fingerprint: yield* digest.digestHex(Digest.sha256, Array.headNonEmpty(input).bytes),
				folder,
				types: Array.map(input, Struct.get('type'))
			})
		})
	}
})
