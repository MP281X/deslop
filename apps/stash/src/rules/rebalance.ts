import {Array, Effect, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {HALF_OF_A_SPLIT, SPLIT_ABOVE, TagRow, tagLabel} from './shared.ts'

import {NoteId, TagDefinition, TagName} from '#notes/contract.ts'
import {indexTags} from '#notes/migrations.ts'
import {asNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

class Member extends Schema.Class<Member, {readonly brand: unique symbol}>('stash/Member')({
	id: NoteId,
	summary: Schema.String,
	title: Schema.String
}) {}
const unchanged = Schema.toEquivalence(Schema.Array(Member))

export const balanceTags = Effect.fn('Pages.rebalance')(function* () {
	const sql = yield* SqlClient.SqlClient
	const organizer = yield* Organizer
	const listTags = SqlSchema.findAll({
		Request: Schema.Void,
		Result: TagRow,
		execute: () => sql`
				SELECT tags.name, tags.definition, tags.writtenAt, count(*) AS count, max(notes.readAt) AS newest
				FROM tags JOIN note_tags ON note_tags.tag = tags.name JOIN notes ON notes.id = note_tags.noteId
				GROUP BY tags.name ORDER BY count DESC, tags.name
			`
	})
	const tags = asNotesError(listTags())
	const members = SqlSchema.findAll({
		Request: TagName,
		Result: Member,
		execute: tag => sql`
			SELECT notes.id, notes.summary, notes.title FROM notes JOIN note_tags ON note_tags.noteId = notes.id
			WHERE note_tags.tag = ${tag} ORDER BY notes.createdAt DESC, notes.id DESC
		`
	})

	const split = Effect.fnUntraced(function* (tag: TagRow, found: readonly TagRow[], notes: readonly Member[]) {
		const answer = yield* organizer.split({
			notes,
			tag: TagRow.entry(tag),
			tags: Array.map(found, row => TagRow.entry(row))
		})
		const known = Array.map(notes, Struct.get('id'))
		const halves = Array.map(answer.tags, half => ({
			...half,
			name: tagLabel(half.name),
			notes: Array.dedupe(Array.intersection(half.notes, known))
		}))
		const [first, second] = halves
		if (
			halves.length !== 2 ||
			Predicate.isUndefined(first) ||
			Predicate.isUndefined(second) ||
			first.name === second.name ||
			Array.some(
				halves,
				half =>
					!Schema.is(TagName)(half.name) ||
					!Schema.is(TagDefinition.fields.definition)(half.definition) ||
					half.name === tag.name ||
					half.notes.length < HALF_OF_A_SPLIT
			) ||
			Array.isReadonlyArrayNonEmpty(Array.intersection(first.notes, second.notes)) ||
			Number.sumAll(Array.map(halves, half => half.notes.length)) < notes.length * 0.9
		) {
			yield* Effect.logWarning('The organizer did not split the tag in two', {tag: tag.name})
			return Option.none()
		}
		return Option.some(
			Effect.gen(function* () {
				for (const half of halves) {
					yield* sql`INSERT INTO tags (name, definition) VALUES (${half.name}, ${half.definition})
					ON CONFLICT (name) DO UPDATE SET writtenAt = NULL`
				}
				// The first half also takes any omitted notes. An existing membership wins a collision.
				yield* sql`UPDATE OR IGNORE note_tags SET tag = CASE WHEN noteId IN ${sql.in(second.notes)}
				THEN ${second.name} ELSE ${first.name} END WHERE tag = ${tag.name}`
			})
		)
	})

	const balance = Effect.fnUntraced(function* (tag: TagRow, found: readonly TagRow[]) {
		const notes = yield* asNotesError(members(tag.name))
		if (notes.length !== tag.count) return false
		// A split that fails is tried again at the next pass, and holds back no page.
		const move = yield* Effect.catch(split(tag, found, notes), cause =>
			Effect.as(Effect.logWarning('A tag was not split', {cause, tag: tag.name}), Option.none())
		)
		if (Option.isNone(move)) return false
		const ids = Array.map(notes, Struct.get('id'))
		return yield* pipe(
			Effect.gen(function* () {
				// The model ran outside the transaction. A changed set gets a fresh decision on the next pass.
				if (!unchanged(notes, yield* members(tag.name))) return false
				yield* move.value
				yield* sql`DELETE FROM note_tags WHERE tag = ${tag.name}`
				yield* sql`DELETE FROM tags WHERE name = ${tag.name}`
				// Its page goes with it, so a later tag of the same name starts from its own notes.
				yield* sql`DELETE FROM pages WHERE tag = ${tag.name}`
				yield* indexTags(sql, sql`id IN ${sql.in(ids)}`)
				return true
			}),
			sql.withTransaction,
			asNotesError,
			Effect.tap(changed => (changed ? Reactivity.invalidate({notes: []}) : Effect.void))
		)
	})

	// Refresh the census only after a move. A pass over balanced tags reads it once.
	const initial = yield* tags
	return yield* Effect.reduce(
		initial,
		() => initial,
		(found, original) =>
			pipe(
				found,
				Array.findFirst(tag => tag.name === original.name && tag.count > SPLIT_ABOVE),
				Option.match({
					onNone: () => Effect.succeed(found),
					onSome: tag => Effect.flatMap(balance(tag, found), changed => (changed ? tags : Effect.succeed(found)))
				})
			)
	)
})
