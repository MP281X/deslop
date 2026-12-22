import {Array, Effect, Number, Option, Record, Schema, String, Struct, pipe} from 'effect'

import type {SqlClient, SqlError} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {NoteChangeVersion, NoteId, NoteItem, NotesCursor, Tag, TagName, TagSymbol} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'

// What the person reads of the notes: the list and its changes, a note's text, and the pictures its post shows.
export function listingQueries(sql: SqlClient.SqlClient) {
	// Repeated TikTok title slides use the next image when available. Documents keep their original order.
	const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['icon', 'picture'])))},
			(SELECT '/api/icons/' || site || '?v=' || hash FROM site_icons WHERE site = notes.site AND hash IS NOT NULL) AS icon,
			(SELECT '/api/notes/' || id || '/pictures/' ||
				CASE WHEN first.fingerprint IS NOT NULL AND EXISTS (
					SELECT 1 FROM note_pictures peer JOIN saved_notes ON saved_notes.id = peer.noteId
					WHERE peer.fingerprint = first.fingerprint AND peer.noteId != first.noteId
				) AND EXISTS (SELECT 1 FROM note_pictures WHERE noteId = notes.id AND position = 1)
				THEN '1' ELSE '0' END || coalesce('?v=' || first.folder, '')
			 FROM note_pictures first WHERE first.noteId = notes.id AND first.position = 0) AS picture,
			(SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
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

	const itemRows = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Row,
		execute: () => sql`SELECT ${itemColumns} FROM saved_notes AS notes ORDER BY createdAt DESC, id DESC`
	})
	const matchingRows = SqlSchema.findAll({
		Request: Schema.Struct({ids: Schema.Option(Schema.Array(NoteId)), query: Search}),
		Result: Row,
		execute: request =>
			sql`SELECT id FROM saved_notes AS notes WHERE ${sql.and([
				searchCondition(request.query),
				...Array.map(Option.toArray(request.ids), ids => sql`id IN ${sql.in(ids)}`)
			])}`
	})
	const symbolRows = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({name: TagName, symbol: TagSymbol}),
		execute: () => sql`SELECT name, symbol FROM ${sql(Tag.table)} WHERE symbol IS NOT NULL`
	})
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
				SELECT ${itemColumns} FROM saved_notes AS notes WHERE id IN ${sql.in(ids)}
				ORDER BY createdAt DESC, id DESC
			`
	})
	const PageRequest = Schema.Struct({cursor: Schema.Option(NotesCursor), limit: Schema.Int, query: Search})
	const placeRows = SqlSchema.findAll({
		Request: Schema.Struct({...PageRequest.fields, skip: Schema.Int}),
		Result: Row,
		execute: request => sql`
				SELECT createdAt, id FROM saved_notes AS notes
				WHERE ${sql.and([
					searchCondition(request.query),
					...Array.map(
						Option.toArray(request.cursor),
						// One row-value bound lets SQLite seek the index instead of scanning the newer notes again.
						cursor => sql`(createdAt, id) < (${cursor.createdAt}, ${cursor.id})`
					)
				])}
				ORDER BY createdAt DESC, id DESC
				LIMIT ${Number.increment(request.limit)} OFFSET ${request.skip}
			`
	})

	type Page = {readonly cursors: readonly NotesCursor[]; readonly more: boolean}
	// Where a page of matching notes stands, newest first, after the cursor's note, and whether any stand after it. A page of none but unreadable rows gives way to the next, so the notes after them are still reached.
	const pageFrom = Effect.fnUntraced(function* (
		request: typeof PageRequest.Type,
		skip: number
	): Effect.fn.Return<Page, SqlError.SqlError | Schema.SchemaError> {
		const rows = yield* placeRows({...request, skip})
		const cursors = yield* readable(NotesCursor, Array.take(rows, request.limit))
		const more = rows.length > request.limit
		if (more && Array.isReadonlyArrayEmpty(cursors)) return yield* pageFrom(request, skip + request.limit)
		return {cursors, more}
	})

	return {
		countMatching: SqlSchema.findOne({
			Request: Search,
			Result: Schema.Struct({count: Schema.Int}),
			execute: query => sql`SELECT count(*) AS count FROM saved_notes AS notes WHERE ${searchCondition(query)}`
		}),
		// The notes with these ids, newest first.
		itemsOf: (ids: readonly NoteId[]) => Effect.flatMap(rowsOf(ids), rows => readable(NoteItem, rows)),
		latestVersion,
		// The notes changed since a version.
		listChanges: (version: number) => Effect.flatMap(changeRows(version), rows => readable(NoteChangeVersion, rows)),
		listItems: Effect.flatMap(itemRows(), rows => readable(NoteItem, rows)),
		matchingIds: (request: {readonly ids: Option.Option<readonly NoteId[]>; readonly query: Option.Option<Query>}) =>
			Effect.flatMap(matchingRows(request), rows => readable(Schema.Struct({id: NoteId}), rows)),
		page: (request: typeof PageRequest.Type) => pageFrom(request, 0),
		symbols: Effect.map(symbolRows(), rows => Record.fromIterableWith(rows, row => [row.name, row.symbol]))
	}
}
