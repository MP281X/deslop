import {Context, DateTime, Duration, Effect, Layer, Option, Schema, Stream, Tuple} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {AiCall} from '#ai-metering/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'

// One delete statement removes at most this many rows, so a long sweep never holds the database for long.
const SWEEP_BATCH = 5000

// Thirty days is the longest report, so the sweep removes every older AI call.
export class Usage extends Context.Service<Usage>()('@deslop/gateway/usage/server/Usage', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// The at index keeps each batch a range read, and an hourly pass over thirty days of calls is cheap.
		const deleteBefore = SqlSchema.findAll({
			Request: DateTimeUtcFromFiniteMillis,
			Result: Schema.Struct({at: Schema.Finite}),
			execute: before => sql`
				DELETE FROM ${sql(AiCall.table)} WHERE rowid IN (
					SELECT rowid FROM ${sql(AiCall.table)} WHERE at < ${before} LIMIT ${SWEEP_BATCH}
				) RETURNING at
			`
		})
		// Batch after batch until one comes back short; the count is every row removed.
		const sweep = Stream.paginate(undefined, () =>
			DateTime.now.pipe(
				Effect.flatMap(now => deleteBefore(DateTime.subtractDuration(now, Duration.days(30)))),
				Effect.map(rows => Tuple.make(rows, rows.length === SWEEP_BATCH ? Option.some(undefined) : Option.none()))
			)
		).pipe(
			Stream.runCount,
			Effect.tap(deleted => Effect.logInfo(`Deleted ${deleted} AI calls older than 30 days`))
		)
		// At start, then hourly, so an owner that stopped calling is cleaned too; a failed sweep is tried again next hour.
		yield* everySoOften(
			'Usage.sweep',
			{every: '1 hour', failed: 'Old usage could not be deleted'},
			Effect.map(sweep, deleted => deleted > 0)
		)
		return {sweep}
	})
}) {
	// The table is made by the service that owns it.
	static readonly layer = Layer.provide(Layer.effect(Usage, Usage.make), AiProxy.migrations)
}
