import {Array, Effect, FileSystem, Option, Path, Schema} from 'effect'

import {Digest} from 'effect/crypto'
import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {NoteId} from './contract.ts'
import {captureKey, captureUrl, imageKey, linkKey} from './shared.ts'

// What makes each saved note the one a later capture repeats. The oldest of notes that already repeat one another keeps it and the rest keep none, so nothing saved is joined without evidence.
export const keptIdentities = Effect.fn('Notes.keptIdentities')(function* (sql: SqlClient.SqlClient) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	const rows = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({
			file: Schema.OptionFromNullOr(Schema.String),
			id: NoteId,
			text: Schema.String,
			url: Schema.OptionFromNullOr(Schema.String)
		}),
		execute: () => sql`SELECT id, file, text, url FROM notes ORDER BY createdAt, id`
	})()
	// Only the database being migrated can name its originals. A fresh memory database has no photos.
	const database = yield* SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({file: Schema.String}),
		execute: () => sql`SELECT file FROM pragma_database_list WHERE name = 'main'`
	})()
	const directory = path.dirname(database.file)
	const known = Array.getSomes(
		yield* Effect.forEach(
			rows,
			Effect.fnUntraced(function* (row) {
				if (Option.isNone(row.file)) {
					return Option.some({
						id: row.id,
						identity: Option.match(row.url, {
							onNone: () => captureKey(row.text),
							onSome: url => linkKey(captureUrl(url) ?? url)
						})
					})
				}
				// A photo whose file is gone has no bytes to compare.
				const bytes = yield* Effect.option(fs.readFile(path.join(directory, 'images', row.id)))
				if (Option.isNone(bytes)) return Option.none()
				return Option.some({id: row.id, identity: imageKey(yield* digest.digestHex(Digest.sha256, bytes.value))})
			}),
			{concurrency: 1}
		)
	)
	const kept = Array.dedupeWith(known, (left, right) => left.identity === right.identity)
	yield* Effect.logInfo('Note identities', {
		duplicates: known.length - kept.length,
		kept: kept.length,
		notes: rows.length
	})
	return kept
})
