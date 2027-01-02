import {Array, Effect, HashSet, Iterable, Record, Schema, String, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient, Statement} from 'effect/sql'

import {NoteWord} from './contract.ts'
import {searchable} from './shared.ts'

// Fold Latin accents as unicode61 does. Keep the tag vocabulary separate so changing
// membership never loads a multi-megabyte document into the server.
const indexWords = Effect.fnUntraced(function* (
	sql: SqlClient.SqlClient,
	input: {readonly hit: number; readonly tagged: boolean; readonly text: string}
) {
	const words = pipe(
		input.text,
		String.toLowerCase,
		String.normalize('NFD'),
		String.replaceAll(/(?<=[a-z])\p{M}+/gu, ''),
		String.normalize('NFC'),
		String.matchAll(/(?<![\p{L}\p{N}])[a-zа-яё]{3,25}(?![\p{L}\p{N}])/gu),
		Iterable.map(match => match[0]),
		HashSet.fromIterable,
		Array.fromIterable
	)
	const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(NoteWord.fields.word)))(words)
	yield* sql`DELETE FROM note_words WHERE hit = ${input.hit} AND tagged = ${input.tagged ? 1 : 0}`
	yield* sql`INSERT INTO note_words SELECT ${input.hit}, ${input.tagged ? 1 : 0}, value FROM json_each(${encoded})`
})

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
			const post = searchable(row.post)
			yield* indexWords(sql, {
				hit: row.rowid,
				tagged: false,
				text: Array.join([fields.title, fields.summary, fields.rules, fields.note, fields.byline, post], ' ')
			})
			yield* indexWords(sql, {hit: row.rowid, tagged: true, text: fields.tags})
			yield* sql`DELETE FROM note_posts WHERE rowid = ${row.rowid}`
			yield* sql`INSERT INTO note_posts ${sql.insert({...fields, post, rowid: row.rowid})}`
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
		Effect.fnUntraced(function* (row) {
			const tags = searchable(row.tags)
			yield* indexWords(sql, {hit: row.rowid, tagged: true, text: tags})
			yield* sql`UPDATE note_search SET tags = ${tags} WHERE rowid = ${row.rowid}`
			yield* sql`UPDATE note_posts SET tags = ${tags} WHERE rowid = ${row.rowid}`
		}),
		{concurrency: 1, discard: true}
	)
})
