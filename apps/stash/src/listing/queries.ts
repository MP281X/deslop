import {Array, Effect, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {PICTURES} from '@deslop/components/widget'

import {Note, NoteId, NoteItem, NotePage, NoteStatus} from '#notes/contract.ts'
import type {Lesson} from '#notes/contract.ts'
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
				// A word counts by where it stands: title, summary, rules and tags, then little in the written note and hardly in the whole post, whose length would drown the rest.
				return {
					order: sql`distance, ${NEWEST}`,
					source: sql`notes JOIN (
						SELECT rowid AS hit, bm25(note_search, 10, 5, 5, 0.5, 1, 0.05) AS distance FROM note_search WHERE note_search MATCH ${words}
					) ON hit = notes.rowid WHERE ${condition}`
				}
			}
		})
	}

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

	const noteOf = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Note.select.mapFields(Struct.pick(['lessons', 'note'])),
		execute: id => sql`SELECT lessons, note FROM notes WHERE id = ${id}`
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
		execute: () => sql`SELECT ${itemColumns} FROM notes
			WHERE EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 0)
			ORDER BY ${NEWEST} LIMIT ${PICTURES}`
	})

	return {
		countMatching: SqlSchema.findOne({
			Request: Search,
			Result: Schema.Struct({count: Schema.Int}),
			execute: search => sql`SELECT count(*) AS count FROM ${searched(search).source}`
		}),
		// The notes with these ids, in their order.
		itemsOf: (ids: readonly NoteId[]) => Effect.map(rowsOf(ids), Array.getSomes),
		// The notes a search finds, the best match of its words first, else the newest; a limit of -1 is all of them.
		matching: (request: Parameters<typeof matchingRows>[0]) => Effect.map(matchingRows(request), Array.getSomes),
		// What a note says as it opens. One read before Stash wrote any says the rules it taught.
		pageOf: Effect.fnUntraced(function* (id: NoteId) {
			const found = yield* noteOf(id)
			if (Option.isNone(found)) return Option.none()
			const rules = pipe(
				found.value.lessons,
				Option.getOrElse(Array.empty<Lesson>),
				Array.map(lesson => `- **${lesson.heading}:** ${lesson.rule}`)
			)
			return Option.some(
				NotePage.make({
					note: Option.getOrElse(found.value.note, () => Array.join(rules, '\n')),
					shapes: Record.fromIterableWith(yield* shapesOf(id), row => [`${row.position}`, row.shape])
				})
			)
		}),
		widget: Effect.fnUntraced(function* (since: DateTime.Utc) {
			const counted = yield* counts(since)
			return {...counted, items: Array.getSomes(yield* pictures())}
		}, sql.withTransaction)
	}
}
