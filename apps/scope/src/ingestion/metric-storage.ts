import type {DateTime} from 'effect'
import {Array, Effect, Option, Schema} from 'effect'

import type {SqlClient, SqlError} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

// The stored sender an arriving row names; an absent run or release matches only another absence.
const arrivingSender = (sql: SqlClient.SqlClient) => sql`
	resources.service = arriving.value ->> 'service' AND resources.runtime = arriving.value ->> 'runtime'
	AND resources.run IS arriving.value ->> 'run' AND resources.version IS arriving.value ->> 'version'
`

// Metric series and their points: a batch adds the new series, then the points it had not stored.
export function metricStorage(
	sql: SqlClient.SqlClient,
	saveResources: (batch: string, path: string) => Effect.Effect<unknown, SqlError.SqlError>
) {
	const sender = arrivingSender(sql)
	const saveMetrics = SqlSchema.findOne({
		Request: Schema.fromJsonString(Schema.Struct({identified: Schema.Boolean, metrics: Schema.Array(Schema.Json)})),
		Result: Schema.Struct({changed: Schema.Boolean}),
		execute: batch =>
			Effect.gen(function* () {
				yield* saveResources(batch, '$.metrics')
				// A series is its sender, name and label set; the row keeps what every export of it repeats.
				yield* sql`
					INSERT INTO metrics (resource, name, description, unit, kind, monotonic, attributes)
					SELECT DISTINCT
						resources.id, arriving.value ->> 'name', arriving.value ->> 'description',
						arriving.value ->> 'unit', arriving.value ->> 'kind', arriving.value ->> 'monotonic',
						arriving.value ->> 'attributes'
					FROM json_each(${batch}, '$.metrics') AS arriving
					JOIN resources ON ${sender}
					ON CONFLICT DO NOTHING
				`
				// Points are cumulative snapshots: a retried export's point has its time already, so it is kept once.
				const added = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({metric: Schema.Int})))(
					yield* sql`
						INSERT INTO metric_points (metric, start, time, value, count, sum, min, max, bounds, buckets)
						SELECT
							metrics.id, point.value ->> 'start', point.value ->> 'time', point.value ->> 'value',
							point.value ->> 'count', point.value ->> 'sum', point.value ->> 'min', point.value ->> 'max',
							coalesce(point.value ->> 'bounds', '[]'), coalesce(point.value ->> 'buckets', '[]')
						FROM json_each(${batch}, '$.metrics') AS arriving
						JOIN resources ON ${sender}
						JOIN metrics ON metrics.resource = resources.id AND metrics.name = arriving.value ->> 'name'
							AND metrics.attributes = arriving.value ->> 'attributes'
						JOIN json_each(arriving.value, '$.points') AS point
						WHERE true
						ON CONFLICT DO NOTHING
						RETURNING metric
					`
				)
				return {changed: Array.isReadonlyArrayNonEmpty(added)}
			})
	})
	const deleteMetrics = Effect.fnUntraced(function* (cutoff: Option.Option<DateTime.Utc>) {
		if (Option.isNone(cutoff)) {
			yield* sql`DELETE FROM metric_points`
			yield* sql`DELETE FROM metrics`
			return true
		}
		const deleted = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({metric: Schema.Int})))(
			yield* sql`DELETE FROM metric_points WHERE time < ${cutoff.value} RETURNING metric`
		)
		yield* sql`DELETE FROM metrics WHERE NOT EXISTS (SELECT 1 FROM metric_points WHERE metric_points.metric = metrics.id)`
		return Array.isReadonlyArrayNonEmpty(deleted)
	})
	// The same victim batch supplies every dependent delete and the keys its readers are watching.
}
