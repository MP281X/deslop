import {Array, Effect, Option, Ref, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {NoteId, Tag} from '#notes/contract.ts'
import {indexTags} from '#notes/migrations.ts'
import {Notes} from '#notes/server.ts'
import {asNotesError} from '#notes/writes.ts'
import {NEW_TAG_NOTES, Organizer} from '#tags/server.ts'

class Loose extends Schema.Class<Loose, {readonly brand: unique symbol}>('stash/Loose')({
	id: NoteId,
	summary: Schema.String,
	title: Schema.String
}) {}

// Adds the tag that enough of the notes under none have in common, and files them under it. The same notes are not asked about twice.
export const widenTags = Effect.fn('Rules.widenTags')(function* (asked: Ref.Ref<readonly NoteId[]>) {
	const sql = yield* SqlClient.SqlClient
	const notes = yield* Notes
	const organizer = yield* Organizer
	const loose = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Loose,
		execute: () => sql`SELECT id, summary, title FROM notes
			WHERE status = 'ready' AND id NOT IN (SELECT noteId FROM note_tags) ORDER BY createdAt DESC, id DESC`
	})
	const add = SqlSchema.void({
		Request: Tag.insert,
		execute: tag => sql`INSERT INTO ${sql(Tag.table)} ${sql.insert(tag)}`
	})
	const found = yield* asNotesError(loose())
	const ids = Array.map(found, Struct.get('id'))
	if (ids.length < NEW_TAG_NOTES || Array.isReadonlyArrayEmpty(Array.difference(ids, yield* Ref.get(asked)))) {
		return false
	}
	const tags = yield* notes.tags
	const answer = yield* organizer.widen({notes: found, tags})
	yield* Ref.set(asked, ids)
	// One read again or deleted meanwhile no longer counts.
	const shared = pipe(
		yield* asNotesError(loose()),
		Array.map(Struct.get('id')),
		Array.intersection(Option.match(answer, {onNone: () => [], onSome: Struct.get('notes')}))
	)
	const tag = pipe(
		answer,
		Option.flatMap(Schema.decodeOption(Tag.json)),
		Option.filter(
			given => shared.length >= NEW_TAG_NOTES && !pipe(tags, Array.map(Struct.get('name')), Array.contains(given.name))
		)
	)
	if (Option.isNone(tag)) return false
	// The others get a turn of their own.
	yield* Ref.set(asked, [])
	yield* pipe(
		add({...tag.value, writtenAt: Option.none()}),
		Effect.andThen(sql`INSERT INTO note_tags (noteId, position, tag)
			SELECT id, 0, ${tag.value.name} FROM notes
			WHERE id IN ${sql.in(shared)} AND id NOT IN (SELECT noteId FROM note_tags)`),
		Effect.andThen(indexTags(sql, sql`id IN ${sql.in(shared)}`)),
		sql.withTransaction,
		Reactivity.mutation({notes: []}),
		asNotesError
	)
	return true
})
