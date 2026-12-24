import {Array, Effect, Option, Schema, String, Struct, pipe} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {NoteChangeVersion, NoteId, NoteItem, NoteStatus} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'

// What the person reads of the notes: the list and its changes, a note's text, and the pictures its post shows.
export function listingQueries(sql: SqlClient.SqlClient) {
	// Repeated TikTok title slides use the next image when available. Documents keep their original order.
	const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['icon', 'picture', 'pictures'])))},
			(SELECT '/api/icons/' || site || '?v=' || hash FROM site_icons WHERE site = notes.site AND hash IS NOT NULL) AS icon,
			(SELECT '/api/notes/' || id || '/pictures/' ||
				CASE WHEN first.fingerprint IS NOT NULL AND EXISTS (
					SELECT 1 FROM note_pictures peer
					WHERE peer.fingerprint = first.fingerprint AND peer.noteId != first.noteId
				) AND EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 1)
				THEN '1' ELSE '0' END || '?v=' || coalesce(first.folder, first.noteId)
			 FROM note_pictures first WHERE first.noteId = notes.id AND first.position = 0) AS picture,
			(SELECT count(*) FROM note_pictures WHERE noteId = notes.id) AS pictures,
			(SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
		) AS tags`

	// No query is every note, and no status notes of any.
	const Search = Schema.Struct({query: Schema.Option(Query), status: Schema.Option(NoteStatus)})

	// Every #tag is one of the note's tags, every from:word its kind or a part of its link's site, and every other word is in its texts or tags. A query with no word search can use matches nothing, for agents and people alike.
	function searchCondition(search: typeof Search.Encoded) {
		const status = Option.match(search.status, {onNone: () => sql`1`, onSome: found => sql`status = ${found}`})
		return Option.match(search.query, {
			onNone: () => status,
			onSome: found => {
				if (Query.isBlank(found)) return sql`0`
				return sql.and([
					status,
					...Array.map(
						found.tags,
						name => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${name})`
					),
					// Its kind, or a whole part of its site between dots, so `.youtube.` finds `.youtube.com.`.
					...Array.map(
						found.sources,
						name => sql`(lower(source) = ${name} OR instr('.' || site || '.', ${`.${name}.`}) > 0)`
					),
					...Array.map(
						found.terms,
						term => sql`notes.rowid IN (
							SELECT rowid FROM note_search WHERE note_search MATCH ${`"${String.replaceAll(term, '"', '""')}"*`}
						)`
					)
				])
			}
		})
	}

	// One row that cannot be read never hides the others: it is left out, and the log says which.
	const Row = Schema.Record(Schema.String, Schema.Unknown)
	function readable<S extends Schema.ConstraintDecoder<unknown>>(schema: S, rows: readonly (typeof Row.Type)[]) {
		return Effect.catchTag(Schema.decodeEffect(Schema.Array(schema))(rows), 'SchemaError', () =>
			pipe(
				rows,
				Effect.forEach(
					row =>
						Schema.decodeEffect(schema)(row).pipe(
							Effect.asSome,
							Effect.catchTag('SchemaError', error =>
								Effect.as(Effect.logWarning('A saved note could not be read', {error, id: row['id']}), Option.none())
							)
						),
					{concurrency: 1}
				),
				Effect.map(Array.getSomes)
			)
		)
	}

	const latestVersion = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({version: Schema.Int}),
		execute: () => sql`SELECT coalesce(max(version), 0) AS version FROM ${sql(NoteChangeVersion.table)}`
	})
	const changeRows = SqlSchema.findAll({
		Request: Schema.Int,
		Result: Row,
		execute: version =>
			sql`SELECT id, version FROM ${sql(NoteChangeVersion.table)} WHERE version > ${version} ORDER BY version`
	})
	const rowsOf = SqlSchema.findAll({
		Request: Schema.Array(NoteId),
		Result: Row,
		execute: ids => sql`
				SELECT ${itemColumns} FROM notes WHERE id IN ${sql.in(ids)}
				ORDER BY createdAt DESC, id DESC
			`
	})
	const matchingRows = SqlSchema.findAll({
		Request: Schema.Struct({...Search.fields, limit: Schema.Int, offset: Schema.Natural}),
		Result: Row,
		execute: request => sql`
				SELECT ${itemColumns} FROM notes WHERE ${searchCondition(request)}
				ORDER BY createdAt DESC, id DESC LIMIT ${request.limit} OFFSET ${request.offset}
			`
	})

	return {
		countMatching: SqlSchema.findOne({
			Request: Search,
			Result: Schema.Struct({count: Schema.Int}),
			execute: search => sql`SELECT count(*) AS count FROM notes WHERE ${searchCondition(search)}`
		}),
		// The notes with these ids, newest first.
		itemsOf: (ids: readonly NoteId[]) => Effect.flatMap(rowsOf(ids), rows => readable(NoteItem, rows)),
		latestVersion,
		// The notes changed since a version.
		listChanges: (version: number) => Effect.flatMap(changeRows(version), rows => readable(NoteChangeVersion, rows)),
		// The notes a search matches, newest first; a limit of -1 is all of them.
		matching: (request: Parameters<typeof matchingRows>[0]) =>
			Effect.flatMap(matchingRows(request), rows => readable(NoteItem, rows))
	}
}
