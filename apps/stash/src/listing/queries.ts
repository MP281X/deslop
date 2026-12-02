import {Array, Schema, String, Struct} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {Note, NoteChangeVersion, NoteId, NoteItem, NotesCursor, SavedTextLimit} from '#notes/contract.ts'

// What the person reads of the notes: the list and its changes, a note's text, and the pictures its post shows.
export type Query = typeof Query.Type
const Query = Schema.Struct({tags: Schema.Array(Schema.String), terms: Schema.Array(Schema.String)})
export function listingQueries(sql: SqlClient.SqlClient) {
	// The list's columns, named by the model, and the note's tags in the order the AI gave them as one JSON array.
	const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['status'])))},
			CASE WHEN status = 'refreshing' THEN 'organizing' ELSE status END AS status, (
			SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
		) AS tags`

	// Every #tag is one of the note's tags, and every other word is in its texts or tags.
	function matching(query: {readonly tags: readonly string[]; readonly terms: readonly string[]}) {
		return sql.and([
			...Array.map(query.tags, name => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${name})`),
			...Array.map(
				query.terms,
				term => sql`notes.rowid IN (
					SELECT rowid FROM note_search WHERE note_search MATCH ${`"${String.replaceAll('"', '""')(term)}"*`}
				)`
			)
		])
	}

	const Search = Schema.UndefinedOr(Query)

	function searchCondition(query?: Query) {
		if (query === undefined) return sql`1`
		if (Array.isReadonlyArrayEmpty(query.tags) && Array.isReadonlyArrayEmpty(query.terms)) return sql`0`
		return matching(query)
	}

	const listItems = SqlSchema.findAll({
		Request: Search,
		Result: NoteItem,
		execute: query =>
			sql`SELECT ${itemColumns} FROM notes WHERE ${searchCondition(query)} ORDER BY createdAt DESC, id DESC`
	})
	const findItem = SqlSchema.findOneOption({
		Request: NoteId,
		Result: NoteItem,
		execute: id => sql`SELECT ${itemColumns} FROM notes WHERE id = ${id}`
	})
	const findDetail = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Schema.Struct({
			...NoteItem.fields,
			body: Note.fields.body,
			savedText: Schema.OptionFromNullOr(Schema.String)
		}),
		execute: id => sql`
				SELECT ${itemColumns}, nullif(body, '') AS body,
					CASE WHEN nullif(body, '') IS NULL
						THEN nullif(substr(text, 1, ${SavedTextLimit}), '') END AS savedText
				FROM notes WHERE id = ${id}
			`
	})
	const findMedia = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Schema.Struct(Struct.pick(Note.fields, ['coverRevision', 'url'])),
		execute: id => sql`SELECT coverRevision, url FROM notes WHERE id = ${id}`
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
		Request: Schema.Struct({...Query.fields, cursor: Schema.OptionFromNullOr(NotesCursor), limit: Schema.Int}),
		Result: NoteItem,
		execute: request => sql`
				SELECT ${itemColumns} FROM notes
				WHERE ${sql.and([
					matching(request),
					...Array.map(
						Array.fromNullishOr(request.cursor),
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
			Request: Query,
			Result: Schema.Struct({count: Schema.Int}),
			execute: query => sql`SELECT count(*) AS count FROM notes WHERE ${matching(query)}`
		}),
		findDetail,
		findItem,
		findMedia,
		latestVersion,
		listChanges,
		listItems,
		pageItems
	}
}
