import {Effect, Option, Schema} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient, SqlError} from 'effect/sql'

import {Note, NoteDestination, NoteId, RetiredNote} from './contract.ts'

// Resolve through every later join; an unknown root and a chain that ended in deletion are different.
export function retirement(sql: SqlClient.SqlClient) {
	const current = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Schema.Struct({id: NoteId}),
		execute: id => sql`SELECT id FROM ${sql(Note.table)} WHERE id = ${id}`
	})
	const retired = SqlSchema.findOneOption({
		Request: NoteId,
		Result: RetiredNote,
		execute: id => sql`SELECT id, mergedInto FROM ${sql(RetiredNote.table)} WHERE id = ${id}`
	})

	const follow = Effect.fnUntraced(function* (
		id: NoteId
	): Effect.fn.Return<Option.Option<NoteId>, SqlError.SqlError | Schema.SchemaError> {
		return yield* Option.match(yield* current(id), {
			onNone: () =>
				Effect.flatMap(
					retired(id),
					Option.match({
						onNone: () => Effect.succeedNone,
						onSome: row => Option.match(row.mergedInto, {onNone: () => Effect.succeedNone, onSome: follow})
					})
				),
			onSome: found => Effect.succeedSome(found.id)
		})
	})

	return {
		destination: Effect.fnUntraced(function* (id: NoteId) {
			return yield* Option.match(yield* retired(id), {
				onNone: () => Effect.succeed<NoteDestination>(NoteDestination.cases.Missing.make({})),
				onSome: Effect.fnUntraced(function* (row) {
					return Option.match(Option.flatten(yield* Effect.transposeOption(Option.map(row.mergedInto, follow))), {
						onNone: () => NoteDestination.cases.Removed.make({}),
						onSome: into => NoteDestination.cases.Joined.make({into})
					})
				})
			})
		}),
		retired
	}
}
