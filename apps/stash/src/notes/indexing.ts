import {Effect, Record, Schema, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient, Statement} from 'effect/sql'

import {searchable} from './shared.ts'

// The search row of each note the condition selects, from its texts and tags as `searchable` spells them, so the index and a query fold text alike.
export const indexNotes = Effect.fn('Notes.indexNotes')(function* (
	sql: SqlClient.SqlClient,
	condition: Statement.Fragment
) {
	yield* Effect.forEach(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				note: Schema.String,
				post: Schema.String,
				rowid: Schema.Int,
				rules: Schema.String,
				summary: Schema.String,
				tags: Schema.String,
				title: Schema.String
			}),
			execute: () => sql`
			SELECT rowid, title, summary, coalesce(note, '') AS note,
				(SELECT coalesce(group_concat(concat_ws(' ', value ->> 'heading', value ->> 'rule'), ' '), '') FROM json_each(iif(json_valid(lessons), lessons, '[]')) WHERE type = 'object') AS rules,
				(SELECT coalesce(group_concat(tag, ' '), '') FROM note_tags WHERE noteId = notes.id) AS tags,
				concat_ws(' ', author, text, url, document) AS post
			FROM notes WHERE ${condition}
		`
		})(),
		row =>
			Effect.andThen(
				sql`DELETE FROM note_search WHERE rowid = ${row.rowid}`,
				sql`INSERT INTO note_search ${sql.insert({...pipe(row, Struct.omit(['rowid']), Record.map(searchable)), rowid: row.rowid})}`
			),
		{concurrency: 1, discard: true}
	)
})

// Only membership changed. Keep the document out of memory and update the folded tags in place.
export const indexTags = Effect.fn('Notes.indexTags')(function* (
	sql: SqlClient.SqlClient,
	condition: Statement.Fragment
) {
	yield* Effect.forEach(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({rowid: Schema.Int, tags: Schema.String}),
			execute:
				() => sql`SELECT rowid, coalesce((SELECT group_concat(tag, ' ') FROM note_tags WHERE noteId = notes.id), '') AS tags
			FROM notes WHERE ${condition}`
		})(),
		row => sql`UPDATE note_search SET tags = ${searchable(row.tags)} WHERE rowid = ${row.rowid}`,
		{concurrency: 1, discard: true}
	)
})
