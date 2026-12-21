import {DateTime, Duration, Effect, Function, Option, Schema, Stream, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

// When a row deleted now goes for good, as its `deleteAt` keeps it: the server keeps it 30 seconds, so Undo can bring it back. The screen offers Undo for less, which leaves a slow one time to arrive.
export const undoUntil = Effect.map(DateTime.now, DateTime.addDuration('30 seconds'))

// Deletes for good what nobody brought back. The table keeps each row's due time in a nullable `deleteAt`, so a restart picks up where the last run stopped. `purge` deletes one row still due at the instant it is given: it reads the row again in its own transaction, since an Undo may have landed meanwhile. One that fails is logged and tried again each minute, and never holds up the others.
export const sweepDeletions = Effect.fn('Deletions.sweep')(function* <Id extends string, E, R>(
	table: string,
	options: {
		readonly id: Schema.Codec<Id, string>
		readonly keys: readonly string[]
		readonly purge: (id: Id, due: DateTime.Utc) => Effect.Effect<unknown, E, R>
	}
) {
	const sql = yield* SqlClient.SqlClient
	const earliest = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({deleteAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
		execute: () => sql`SELECT min(deleteAt) AS deleteAt FROM ${sql(table)} WHERE deleteAt IS NOT NULL`
	})
	const dueBy = SqlSchema.findAll({
		Request: Schema.DateTimeUtcFromMillis,
		Result: Schema.Struct({id: options.id}),
		execute: due => sql`SELECT id FROM ${sql(table)} WHERE deleteAt <= ${due} ORDER BY deleteAt`
	})
	const sweep = Effect.fnUntraced(function* (earliestDue: DateTime.Utc) {
		// A timer may fire a moment early, and what it was set for is due all the same.
		const due = DateTime.max(yield* DateTime.now, earliestDue)
		yield* Effect.forEach(
			yield* dueBy(due),
			row =>
				Effect.ignore(options.purge(row.id, due), {
					log: 'Warn',
					message: `A deleted row of ${table} could not be removed`
				}),
			{concurrency: 1, discard: true}
		)
	})
	yield* sql.reactive(options.keys, earliest()).pipe(
		Stream.switchMap(next =>
			Option.match(next.deleteAt, {
				onNone: () => Stream.empty,
				onSome: due =>
					pipe(
						DateTime.now,
						Effect.flatMap(now => Effect.sleep(pipe(now, DateTime.distance(due), Duration.max(Duration.zero)))),
						Effect.as(Stream.tick('1 minute')),
						Stream.unwrap,
						Stream.map(Function.constant(due))
					)
			})
		),
		Stream.runForEach(sweep),
		// A database busy for a moment must not end the sweep until the next restart.
		Effect.catch(error =>
			Effect.andThen(
				Effect.logWarning(`The deleted rows of ${table} could not be read`, error),
				Effect.sleep('1 minute')
			)
		),
		Effect.forever,
		Effect.forkScoped
	)
})
