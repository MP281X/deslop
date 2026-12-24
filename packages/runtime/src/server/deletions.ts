import {Array, DateTime, Duration, Effect, Function, Option, Predicate, Schema, Stream, Tuple, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {round} from '#server/rounds.ts'

// When a row deleted now goes for good, as its `deleteAt` keeps it: the server keeps it 15 minutes, so Undo can bring it back. The screen offers Undo for seconds after the latest of several deletes, and each waits its turn, which leaves room for a long run of slow ones before the first is asked for again. What waits until a delete is final, such as Stash's rules, waits as long.
export const undoUntil = Effect.map(DateTime.now, DateTime.addDuration('15 minutes'))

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
	const nextAfter = SqlSchema.findOne({
		Request: Schema.DateTimeUtcFromMillis,
		Result: Schema.Struct({deleteAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
		execute: after => sql`SELECT min(deleteAt) AS deleteAt FROM ${sql(table)} WHERE deleteAt > ${after}`
	})
	const dueBy = SqlSchema.findAll({
		Request: Schema.DateTimeUtcFromMillis,
		Result: Schema.Struct({id: Schema.Unknown}),
		execute: due => sql`SELECT id FROM ${sql(table)} WHERE deleteAt <= ${due} ORDER BY deleteAt`
	})
	// Each due time still to come, as it passes. A timer may fire a moment early, and what it was set for is due all the same.
	const passing = Effect.fnUntraced(function* (after: DateTime.Utc) {
		const due = Option.getOrUndefined(
			(yield* round('Deletions.next', {attributes: {table}, changed: Function.constFalse}, nextAfter(after))).deleteAt
		)
		if (Predicate.isUndefined(due)) return undefined
		yield* Effect.sleep(pipe(yield* DateTime.now, DateTime.distance(due), Duration.max(Duration.zero)))
		return Tuple.make(due, due)
	})
	const purge = Effect.fnUntraced(
		function* (id: unknown, due: DateTime.Utc) {
			yield* options.purge(yield* Schema.decodeUnknownEffect(options.id)(id), due)
		},
		Effect.ignore({log: 'Warn', message: `A deleted row of ${table} could not be removed`})
	)
	const sweep = Effect.fnUntraced(function* (passed: DateTime.Utc) {
		const due = DateTime.max(yield* DateTime.now, passed)
		const rows = yield* dueBy(due)
		yield* Effect.forEach(rows, row => purge(row.id, due), {concurrency: 1, discard: true})
		return Array.isReadonlyArrayNonEmpty(rows)
	})
	// oxlint-disable-next-line @deslop/lint/every-so-often -- Each row goes at its own due time, which no fixed interval follows; every pass is still a round.
	yield* pipe(
		sql.reactive(options.keys, DateTime.now),
		// A change may land at the very moment a row is due and restart its timer, so each one also sweeps at once, which finishes what an earlier run left due too.
		Stream.switchMap(now => Stream.concat(Stream.make(now), Stream.unfold(now, passing))),
		// What failed is tried again.
		Stream.merge(Stream.mapEffect(Stream.tick('1 minute'), () => DateTime.now)),
		// The app's start runs it for good: each pass, and each look for the next one, is a trace of its own.
		Stream.runForEach(passed =>
			round('Deletions.pass', {attributes: {table}, changed: Function.identity}, sweep(passed))
		),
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
