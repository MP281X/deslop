import {Array, Effect, Function, Option, Predicate, Record, Schema, Struct} from 'effect'
import type {DateTime} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {PICTURES} from '@deslop/components/widget'

import {ranking} from './search.ts'

import {Note, NoteId, NoteItem, NotePage, NoteStatus} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'

// What the person reads of the notes: the list, a note's text, and the pictures its post shows.
export function listingQueries(sql: SqlClient.SqlClient) {
	// Repeated TikTok title slides use the next image when available. Documents keep their original order.
	const tilePosition = sql`CASE WHEN first.fingerprint IS NOT NULL AND EXISTS (
			SELECT 1 FROM note_pictures peer
			WHERE peer.fingerprint = first.fingerprint AND peer.noteId != first.noteId
		) AND EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 1)
		THEN 1 ELSE 0 END`
	const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['icon', 'lessons', 'picture', 'pictures', 'shape'])))},
			(SELECT '/api/icons/' || site || '?v=' || hash FROM site_icons WHERE site = notes.site AND hash IS NOT NULL) AS icon,
			(SELECT '/api/notes/' || id || '/pictures/' || (${tilePosition}) || '?v=' || coalesce(first.folder, first.noteId)
			 FROM note_pictures first WHERE first.noteId = notes.id AND first.position = 0) AS picture,
			(SELECT shown.shape FROM note_pictures first
			 JOIN note_pictures shown ON shown.noteId = first.noteId AND shown.position = (${tilePosition})
			 WHERE first.noteId = notes.id AND first.position = 0) AS shape,
			(SELECT count(*) FROM note_pictures WHERE noteId = notes.id) AS pictures,
			(SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
		) AS tags`

	const rank = ranking(sql)
	const NEWEST = sql`createdAt DESC, id DESC`

	// One row that cannot be read never hides the others: it is left out, and the log says which.
	const Row = Schema.OptionFromNullOr(NoteItem).pipe(
		Schema.catchDecoding(issue =>
			Effect.as(
				Effect.logWarning('A saved note could not be read', {
					id: Predicate.hasProperty(issue.input, 'id') ? issue.input.id : undefined
				}),
				Option.some(Option.none())
			)
		)
	)

	const wall = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Row,
		execute: () => sql`SELECT ${itemColumns}, NULL AS lessons FROM notes ORDER BY ${NEWEST}`
	})
	// Count and page the same hits, then read pictures and lessons for just that page.
	const matching = SqlSchema.findOne({
		Request: Schema.Struct({
			limit: Schema.Int,
			offset: Schema.Natural,
			query: Schema.Option(Query),
			status: Schema.Option(NoteStatus)
		}),
		Result: Schema.Struct({rows: Schema.fromJsonString(Schema.Array(Schema.Int)), total: Schema.Int}),
		execute: Effect.fnUntraced(function* (request) {
			const status = Option.match(request.status, {onNone: () => sql`1`, onSome: found => sql`status = ${found}`})
			const matches = yield* Option.match(request.query, {
				onNone: () => Effect.succeed(sql`SELECT rowid AS hit, 0 AS score, createdAt, id FROM notes WHERE ${status}`),
				onSome: Effect.fnUntraced(function* (found) {
					if (Query.isBlank(found)) return sql`SELECT rowid AS hit, 0 AS score, createdAt, id FROM notes WHERE 0`
					const condition = sql.and([
						status,
						...Array.map(
							found.tags,
							name => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${name})`
						),
						// A source names a kind or a complete part of the site between dots.
						...Array.map(
							found.sources,
							name => sql`(lower(source) = ${name} OR instr('.' || site || '.', ${`.${name}.`}) > 0)`
						)
					])
					if (Array.isReadonlyArrayEmpty(found.terms)) {
						return sql`SELECT rowid AS hit, 0 AS score, createdAt, id FROM notes WHERE ${condition}`
					}
					const parts = yield* rank(found.terms)
					// Bucket size so tiny wording changes don't break ties. SQLite can
					// read these lengths without fetching the document or note.
					const kib = sql`((octet_length(title) + octet_length(summary) + coalesce(octet_length(lessons), 0) +
						coalesce(octet_length(note), 0) + octet_length(text) + coalesce(octet_length(document), 0)) / 1024)`
					// A question has many chances to match a long transcript by accident.
					// Discount those scores by at most half. Two actual clues in the
					// compact fields earn one extra vote, never a bonus per word.
					const points = found.terms.length > 5 ? sql`points * (0.5 + 4.0 / (8 + ${kib}))` : sql`points`
					return sql`SELECT hit, ${points} + iif(clues < 2, 0, 32.0 / (2 + ${kib})) AS score, createdAt, id FROM (SELECT hit, sum(points) AS points, sum(clue) AS clues FROM (${parts}) GROUP BY hit)
						JOIN notes ON notes.rowid = hit WHERE ${condition}`
				})
			})
			return yield* sql`WITH matches AS MATERIALIZED (${matches}) SELECT count(*) AS total,
				(SELECT json_group_array(hit) FROM (SELECT hit FROM matches ORDER BY score DESC, ${NEWEST} LIMIT ${request.limit} OFFSET ${request.offset})) AS rows
			FROM matches`
		})
	})
	const page = SqlSchema.findAll({
		Request: Schema.fromJsonString(Schema.Array(Schema.Int)),
		Result: Row,
		execute: rows => sql`SELECT ${itemColumns}, lessons FROM (SELECT key, value FROM json_each(${rows})) AS hits
			JOIN notes ON notes.rowid = hits.value ORDER BY hits.key`
	})

	const noteOf = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Note.select.mapFields(Struct.pick(['note'])),
		execute: id => sql`SELECT note FROM notes WHERE id = ${id}`
	})
	const shapesOf = SqlSchema.findAll({
		Request: NoteId,
		Result: Schema.Struct({position: Schema.Int, shape: Schema.Finite}),
		execute: id => sql`SELECT position, shape FROM note_pictures WHERE noteId = ${id} AND shape > 0`
	})

	const counts = SqlSchema.findOne({
		Request: Schema.DateTimeUtcFromMillis,
		Result: Schema.Struct({fresh: Schema.Int, stuck: Schema.Int, total: Schema.Int}),
		execute: since => sql`SELECT count(*) AS total, count(*) FILTER (WHERE createdAt > ${since}) AS fresh,
			count(*) FILTER (WHERE status = 'failed' AND retryAt IS NULL) AS stuck FROM notes`
	})
	const pictures = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Row,
		execute: () => sql`SELECT ${itemColumns}, lessons FROM notes
			WHERE EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 0)
			ORDER BY ${NEWEST} LIMIT ${PICTURES}`
	})

	return {
		// The notes a search finds, the best match of its words first, else the newest.
		matching: Effect.fnUntraced(function* (request: Parameters<typeof matching>[0]) {
			const result = yield* matching(request)
			return {items: Array.getSomes(yield* page(result.rows)), total: result.total}
		}),
		// What a note says as it opens.
		pageOf: Effect.fnUntraced(function* (id: NoteId) {
			const found = yield* noteOf(id)
			if (Option.isNone(found)) return Option.none()
			return Option.some(
				NotePage.make({
					note: Option.getOrElse(found.value.note, Function.constant('')),
					shapes: Record.fromIterableWith(yield* shapesOf(id), row => [`${row.position}`, row.shape])
				})
			)
		}),
		wall: Effect.map(wall(), Array.getSomes),
		widget: Effect.fnUntraced(function* (since: DateTime.Utc) {
			const counted = yield* counts(since)
			return {...counted, items: Array.getSomes(yield* pictures())}
		}, sql.withTransaction)
	}
}
