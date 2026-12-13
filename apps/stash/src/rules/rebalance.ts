import {Array, DateTime, Effect, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'

import {Balance, balanceOf, TagRow} from './balance.ts'
import {FOLD_UNDER, tagSpelling} from './shared.ts'

import {NoteId, TagName} from '#notes/contract.ts'
import {indexTags} from '#notes/migrations.ts'
import {asNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

class Member extends Schema.Class<Member, {readonly brand: unique symbol}>('stash/Member')({
	id: NoteId,
	readAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	summary: Schema.String,
	title: Schema.String
}) {}
const unchanged = Schema.toEquivalence(Schema.Array(Member))

export const balanceTags = Effect.fn('Pages.rebalance')(function* (userId: UserId) {
	const sql = yield* SqlClient.SqlClient
	const organizer = yield* Organizer
	const listTags = SqlSchema.findAll({
		Request: Schema.Void,
		Result: TagRow,
		execute: () => sql`
				SELECT tags.name, tags.definition, tags.symbol, tags.createdAt, tags.writtenAt, count(*) AS count, max(notes.readAt) AS newest
				FROM tags JOIN note_tags ON note_tags.tag = tags.name JOIN notes ON notes.id = note_tags.noteId
				GROUP BY tags.name ORDER BY count DESC, tags.name
			`
	})
	const tags = asNotesError(listTags())
	const members = SqlSchema.findAll({
		Request: TagName,
		Result: Member,
		execute: tag => sql`
			SELECT notes.id, notes.readAt, notes.summary, notes.title FROM notes JOIN note_tags ON note_tags.noteId = notes.id
			WHERE note_tags.tag = ${tag} ORDER BY notes.createdAt DESC, notes.id DESC
		`
	})
	const unread = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({count: Schema.Int}),
		execute: () =>
			sql`SELECT count(*) AS count FROM notes WHERE document IS NULL AND rereadIssue IS NULL AND status = 'ready'`
	})

	const split = Effect.fnUntraced(function* (
		tag: TagRow,
		found: readonly TagRow[],
		notes: readonly Member[],
		now: DateTime.Utc
	) {
		const answer = yield* organizer.split(userId, {
			notes,
			tag: TagRow.entry(tag),
			tags: Array.map(found, row => TagRow.entry(row))
		})
		const known = Array.map(notes, Struct.get('id'))
		const halves = Array.map(answer.tags, half => ({
			...half,
			name: tagSpelling(half.name),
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
				half => !Schema.is(TagName)(half.name) || half.name === tag.name || half.notes.length < FOLD_UNDER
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
					yield* sql`INSERT INTO tags (name, definition, createdAt) VALUES (${half.name}, ${half.definition}, ${DateTime.toEpochMillis(now)})
					ON CONFLICT (name) DO UPDATE SET writtenAt = NULL`
				}
				// The first half also takes any omitted notes. An existing membership wins a collision.
				yield* sql`UPDATE OR IGNORE note_tags SET tag = CASE WHEN noteId IN ${sql.in(second.notes)}
				THEN ${second.name} ELSE ${first.name} END WHERE tag = ${tag.name}`
				return true
			})
		)
	})

	const fold = Effect.fnUntraced(function* (
		tag: TagRow,
		others: Array.NonEmptyReadonlyArray<TagRow>,
		notes: readonly Member[]
	) {
		const into = yield* organizer.fold(userId, {
			others: Array.map(others, row => TagRow.entry(row)),
			tag: TagRow.entry(tag),
			titles: Array.map(notes, Struct.get('title'))
		})
		return Option.some(
			Effect.gen(function* () {
				if (!Schema.is(TagName)(into) || into === tag.name || Array.isReadonlyArrayEmpty(yield* members(into))) {
					return false
				}
				yield* sql`UPDATE OR IGNORE note_tags SET tag = ${into} WHERE tag = ${tag.name}`
				// The destination may itself still be waiting for its first page.
				const times = Array.getSomes(Array.map(notes, Struct.get('readAt')))
				if (Array.isReadonlyArrayNonEmpty(times)) {
					const before = Number.decrement(DateTime.toEpochMillis(Array.min(times, DateTime.Order)))
					yield* sql`UPDATE tags SET writtenAt = min(writtenAt, ${before}) WHERE name = ${into}`
				}
				return true
			})
		)
	})

	const balance = Effect.fnUntraced(function* (choice: Balance, found: readonly TagRow[], now: DateTime.Utc) {
		const tag = choice.tag
		const notes = yield* asNotesError(members(tag.name))
		if (notes.length !== tag.count) return false
		const move = yield* Balance.match(choice, {
			Fold: chosen => fold(tag, chosen.others, notes),
			Split: () => split(tag, found, notes, now)
		})
		if (Option.isNone(move)) return false
		const ids = Array.map(notes, Struct.get('id'))
		return yield* pipe(
			Effect.gen(function* () {
				// The model ran outside the transaction. A changed set gets a fresh decision on the next pass.
				if (!unchanged(notes, yield* members(tag.name)) || !(yield* move.value)) return false
				yield* sql`DELETE FROM note_tags WHERE tag = ${tag.name}`
				yield* sql`DELETE FROM tags WHERE name = ${tag.name}`
				// Its page goes with it, so a later tag of the same name starts from its own notes.
				yield* sql`DELETE FROM page_revisions WHERE tag = ${tag.name}`
				yield* sql`DELETE FROM rule_changes WHERE tag = ${tag.name}`
				yield* indexTags(sql, sql`id IN ${sql.in(ids)}`)
				return true
			}),
			sql.withTransaction,
			asNotesError,
			Effect.tap(changed => (changed ? Reactivity.invalidate({noteDetail: ids, notes: [], pages: []}) : Effect.void))
		)
	})

	// Refresh the census only after a move. A pass over balanced tags reads it once.
	const initial = yield* tags
	if ((yield* asNotesError(unread())).count > 0) return initial
	const now = yield* DateTime.now
	return yield* Effect.reduce(
		initial,
		() => initial,
		(found, original) =>
			pipe(
				Array.findFirst(found, tag => tag.name === original.name),
				Option.flatMap(tag => balanceOf(tag, found, now)),
				Option.match({
					onNone: () => Effect.succeed(found),
					onSome: choice =>
						Effect.flatMap(balance(choice, found, now), changed => (changed ? tags : Effect.succeed(found)))
				})
			)
	)
})
