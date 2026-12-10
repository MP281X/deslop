import {Effect, Metric, Schema} from 'effect'

import type {SqlClient} from 'effect/sql'

import {Activity} from './contract.ts'

// Live Activities Apple holds for a trip now.
const activeActivities = Metric.gauge('trips.activities.active', {description: 'Live Activities running now'})

// Sets the Live Activities gauge to what Apple holds for the trip now, after a start or an end.
export const refreshActiveActivities = Effect.fn('Active.refreshActiveActivities')(function* (
	sql: SqlClient.SqlClient
) {
	const rows = yield* Schema.decodeUnknownEffect(Schema.NonEmptyArray(Schema.Struct({total: Schema.Int})))(
		yield* sql`SELECT count(*) AS total FROM ${sql(Activity.table)} WHERE endedAt IS NULL`
	)
	yield* Metric.update(activeActivities, rows[0].total)
})
