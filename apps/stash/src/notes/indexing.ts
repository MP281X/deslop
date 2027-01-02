import {Array, Effect, HashSet, Iterable, Record, Schema, String, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient, Statement} from 'effect/sql'

import {searchable} from './shared.ts'

const Words = Schema.fromJsonString(Schema.Array(Schema.String))

// The search row of each note the condition selects, from its texts and tags as `searchable` spells them, so the index and a query fold text alike.
export const indexNotes = Effect.fn('Notes.indexNotes')(function* (
	sql: SqlClient.SqlClient,
	condition: Statement.Fragment
) {
	yield* Effect.forEach(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				byline: Schema.String,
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
				concat_ws(' ', author, site, source) AS byline,
				concat_ws(' ', text, url, document) AS post
			FROM notes WHERE ${condition}
		`
		})(),
		Effect.fnUntraced(function* (row) {
			const fields = pipe(row, Struct.omit(['rowid', 'post']), Record.map(searchable))
			// Unique unstemmed words keep prefix and spelling lookups out of the long text.
			const words = pipe(
				Array.join([fields.title, fields.summary, fields.rules, fields.note, fields.byline, row.post], ' '),
				String.toLowerCase,
				String.matchAll(/(?<![\p{L}\p{N}])[a-zа-яё]{3,25}(?![\p{L}\p{N}])/gu),
				Iterable.map(match => match[0]),
				HashSet.fromIterable,
				Array.fromIterable
			)
			yield* sql`DELETE FROM note_words WHERE hit = ${row.rowid}`
			yield* sql`INSERT INTO note_words SELECT ${row.rowid}, value FROM json_each(${yield* Schema.encodeEffect(Words)(words)})`
			yield* sql`DELETE FROM note_posts WHERE rowid = ${row.rowid}`
			yield* sql`INSERT INTO note_posts ${sql.insert({...fields, post: searchable(row.post), rowid: row.rowid})}`
			yield* sql`DELETE FROM note_search WHERE rowid = ${row.rowid}`
			yield* sql`INSERT INTO note_search ${sql.insert({...fields, rowid: row.rowid})}`
		}),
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
		row =>
			Effect.andThen(
				sql`UPDATE note_search SET tags = ${searchable(row.tags)} WHERE rowid = ${row.rowid}`,
				sql`UPDATE note_posts SET tags = ${searchable(row.tags)} WHERE rowid = ${row.rowid}`
			),
		{concurrency: 1, discard: true}
	)
})
