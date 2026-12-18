import {Array, Option, Schema, String, Struct} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {NoteChangeVersion, NoteId, NoteItem, NotesCursor} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'

// What the person reads of the notes: the list and its changes, a note's text, and the pictures its post shows.
export function listingQueries(sql: SqlClient.SqlClient) {
	// Repeated TikTok title slides use the next image when available. Documents keep their original order.
	const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['picture', 'pictures', 'reread'])))},
			CASE WHEN status != 'ready' OR document IS NOT NULL THEN 'none'
				WHEN rereadIssue IS NOT NULL THEN 'failed' ELSE 'reading' END AS reread,
			(SELECT '/api/notes/' || id || '/pictures/' ||
				CASE WHEN first.fingerprint IS NOT NULL AND EXISTS (
					SELECT 1 FROM note_pictures peer WHERE peer.fingerprint = first.fingerprint AND peer.noteId != first.noteId
				) AND EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 1)
				THEN '1' ELSE '0' END || coalesce('?v=' || first.folder, '')
			 FROM note_pictures first WHERE first.noteId = notes.id AND first.position = 0) AS picture,
			(SELECT count(*) FROM note_pictures WHERE noteId = notes.id) AS pictures, (
			SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
		) AS tags`

	// No query is every note.
	const Search = Schema.Option(Query)

	// Every #tag is one of the note's tags, every from:word its kind or a part of its link's site, and every other word is in its texts or tags. A query with no word search can use matches nothing, for agents and people alike.
	function searchCondition(query: Option.Option<typeof Query.Encoded>) {
		return Option.match(query, {
			onNone: () => sql`1`,
			onSome: found => {
				if (Query.isBlank(found)) return sql`0`
				return sql.and([
					...Array.map(
						found.tags,
						name => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${name})`
					),
					// Its kind, or a whole part of its link's host between dots, so `.youtube.` finds `.www.youtube.com.`.
					...Array.map(
						found.sources,
						name => sql`(lower(source) = ${name} OR instr('.' || lower(CASE
							WHEN instr(substr(url, instr(url, '://') + 3), '/') > 0
							THEN substr(substr(url, instr(url, '://') + 3), 1, instr(substr(url, instr(url, '://') + 3), '/') - 1)
							ELSE substr(url, instr(url, '://') + 3) END) || '.', ${`.${name}.`}) > 0)`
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

	const listItems = SqlSchema.findAll({
		Request: Search,
		Result: NoteItem,
		execute: query =>
			sql`SELECT ${itemColumns} FROM notes WHERE ${searchCondition(query)} ORDER BY createdAt DESC, id DESC`
	})
	const latestVersion = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({version: Schema.Int}),
		execute: () => sql`SELECT coalesce(max(version), 0) AS version FROM ${sql(NoteChangeVersion.table)}`
	})
	const listChanges = SqlSchema.findAll({
		Request: Schema.Int,
		Result: NoteChangeVersion,
		execute: version =>
			sql`SELECT id, version FROM ${sql(NoteChangeVersion.table)} WHERE version > ${version} ORDER BY version`
	})
	const changedItems = SqlSchema.findAll({
		Request: Schema.Struct({ids: Schema.Array(NoteId), query: Search}),
		Result: NoteItem,
		execute: request => sql`
				SELECT ${itemColumns} FROM notes WHERE id IN ${sql.in(request.ids)} AND ${searchCondition(request.query)}
				ORDER BY createdAt DESC, id DESC
			`
	})
	// A page of matching notes, newest first, after the cursor's note.
	const pageItems = SqlSchema.findAll({
		Request: Schema.Struct({cursor: Schema.Option(NotesCursor), limit: Schema.Int, query: Search}),
		Result: NoteItem,
		execute: request => sql`
				SELECT ${itemColumns} FROM notes
				WHERE ${sql.and([
					searchCondition(request.query),
					...Array.map(
						Option.toArray(request.cursor),
						// One row-value bound lets SQLite seek the index instead of scanning the newer notes again.
						cursor => sql`(createdAt, id) < (${cursor.createdAt}, ${cursor.id})`
					)
				])}
				ORDER BY createdAt DESC, id DESC
				LIMIT ${request.limit}
			`
	})

	return {
		changedItems,
		countMatching: SqlSchema.findOne({
			Request: Search,
			Result: Schema.Struct({count: Schema.Int}),
			execute: query => sql`SELECT count(*) AS count FROM notes WHERE ${searchCondition(query)}`
		}),
		latestVersion,
		listChanges,
		listItems,
		pageItems
	}
}
