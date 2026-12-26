import {Array, Effect, Option, Schema, String, Struct, pipe} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {NoteId, NoteItem, NoteStatus, Tag} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'

// What the person reads of the notes: the list, a note's text, and the pictures its post shows.
export function listingQueries(sql: SqlClient.SqlClient) {
	// Repeated TikTok title slides use the next image when available. Documents keep their original order.
	const tilePosition = sql`CASE WHEN first.fingerprint IS NOT NULL AND EXISTS (
			SELECT 1 FROM note_pictures peer
			WHERE peer.fingerprint = first.fingerprint AND peer.noteId != first.noteId
		) AND EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 1)
		THEN 1 ELSE 0 END`
	const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['icon', 'picture', 'pictures', 'shape'])))},
			(SELECT '/api/icons/' || site || '?v=' || hash FROM site_icons WHERE site = notes.site AND hash IS NOT NULL) AS icon,
			(SELECT '/api/notes/' || id || '/pictures/' || (${tilePosition}) || '?v=' || coalesce(first.folder, first.noteId)
			 FROM note_pictures first WHERE first.noteId = notes.id AND first.position = 0) AS picture,
			(SELECT nullif(shown.shape, 0) FROM note_pictures first
			 JOIN note_pictures shown ON shown.noteId = first.noteId AND shown.position = (${tilePosition})
			 WHERE first.noteId = notes.id AND first.position = 0) AS shape,
			(SELECT count(*) FROM note_pictures WHERE noteId = notes.id) AS pictures,
			(SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
		) AS tags`

	const NEWEST = sql`createdAt DESC, id DESC`

	// No query is every note, and no status notes of any.
	const Search = Schema.Struct({query: Schema.Option(Query), status: Schema.Option(NoteStatus)})

	// Every #tag is one of the note's tags, every from:word its kind or a part of its link's site, and any other word is in its texts or tags. A query with no word search can use matches nothing, for agents and people alike.
	function searched(search: typeof Search.Encoded) {
		const status = Option.match(search.status, {onNone: () => sql`1`, onSome: found => sql`status = ${found}`})
		return Option.match(search.query, {
			onNone: () => ({order: NEWEST, source: sql`notes WHERE ${status}`}),
			onSome: found => {
				if (Query.isBlank(found)) return {order: NEWEST, source: sql`notes WHERE 0`}
				const condition = sql.and([
					status,
					...Array.map(
						found.tags,
						name => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${name})`
					),
					// Its kind, or a whole part of its site between dots, so `.youtube.` finds `.youtube.com.`.
					...Array.map(
						found.sources,
						name => sql`(lower(source) = ${name} OR instr('.' || site || '.', ${`.${name}.`}) > 0)`
					)
				])
				if (Array.isReadonlyArrayEmpty(found.terms)) return {order: NEWEST, source: sql`notes WHERE ${condition}`}
				const words = pipe(
					found.terms,
					Array.map(term => `"${String.replaceAll(term, '"', '""')}"`),
					Array.join(' OR ')
				)
				// A word counts by where it stands: title, summary, rules, tags and, hardly, the whole post, whose length would drown the rest.
				return {
					order: sql`distance, ${NEWEST}`,
					source: sql`notes JOIN (
						SELECT rowid AS hit, bm25(note_search, 10, 5, 5, 3, 0.05) AS distance FROM note_search WHERE note_search MATCH ${words}
					) ON hit = notes.rowid WHERE ${condition}`
				}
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

	const rowsOf = SqlSchema.findAll({
		Request: Schema.Array(NoteId),
		Result: Row,
		execute: ids => sql`
				SELECT ${itemColumns} FROM notes WHERE id IN ${sql.in(ids)}
				ORDER BY instr(${Array.join(ids, ' ')}, id)
			`
	})
	const matchingRows = SqlSchema.findAll({
		Request: Schema.Struct({...Search.fields, limit: Schema.Int, offset: Schema.Natural}),
		Result: Row,
		execute: request => {
			const found = searched(request)
			return sql`SELECT ${itemColumns} FROM ${found.source} ORDER BY ${found.order} LIMIT ${request.limit} OFFSET ${request.offset}`
		}
	})

	return {
		countMatching: SqlSchema.findOne({
			Request: Search,
			Result: Schema.Struct({count: Schema.Int}),
			execute: search => sql`SELECT count(*) AS count FROM ${searched(search).source}`
		}),
		// The notes with these ids, in their order.
		itemsOf: (ids: readonly NoteId[]) => Effect.flatMap(rowsOf(ids), rows => readable(NoteItem, rows)),
		// The notes a search finds, the best match of its words first, else the newest; a limit of -1 is all of them.
		matching: (request: Parameters<typeof matchingRows>[0]) =>
			Effect.flatMap(matchingRows(request), rows => readable(NoteItem, rows)),
		tagNames: SqlSchema.findAll({
			Request: Schema.Void,
			Result: Tag.select.mapFields(Struct.pick(['name'])),
			execute: () => sql`SELECT name FROM ${sql(Tag.table)} ORDER BY name`
		})
	}
}
