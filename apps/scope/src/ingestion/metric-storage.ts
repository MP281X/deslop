import {Array, DateTime, Effect, Option, Schema, Struct} from 'effect'

import type {SqlClient, SqlError} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {StoredMetric, StoredMetricPoint} from '#metrics/contract.ts'

// How many points one eviction batch deletes.
export const EVICTED_POINTS = 1024

// Metric series and their points: a batch adds the new series, then the points it had not stored; an identified sender outranks an anonymous one.
export function metricStorage(
	sql: SqlClient.SqlClient,
	saveResources: (batch: string, path: string) => Effect.Effect<unknown, SqlError.SqlError>,
	deleteOrphanResources: (ids: readonly number[]) => Effect.Effect<unknown, SqlError.SqlError | Schema.SchemaError>
) {
	const Resources = Schema.Array(Schema.Struct({resource: Schema.Int}))
	// The stored sender an arriving row names; an absent run or release matches only another absence.
	const sender = sql`
		resources.service = arriving.value ->> 'service' AND resources.runtime = arriving.value ->> 'runtime'
		AND resources.run IS arriving.value ->> 'run' AND resources.version IS arriving.value ->> 'version'
	`
	return {
		// The oldest points go first, a bounded batch at a time, as traces do; a series goes with its last point.
		deleteMetrics: Effect.fnUntraced(function* (cutoff: Option.Option<DateTime.Utc>) {
			const deleted = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({metric: Schema.Int})))(
				yield* sql`DELETE FROM ${sql(StoredMetricPoint.table)} WHERE id IN (
					SELECT id FROM metric_points
					${Option.match(cutoff, {
						onNone: () => sql``,
						onSome: before => sql`WHERE time < ${DateTime.toEpochMillis(before)}`
					})}
					ORDER BY time, id LIMIT ${EVICTED_POINTS}
				) RETURNING metric`
			)
			if (Array.isReadonlyArrayEmpty(deleted)) return false
			// Only the series that just lost points can have lost their last one.
			const metrics = Array.dedupe(Array.map(deleted, Struct.get('metric')))
			yield* deleteOrphanResources(
				Array.map(
					yield* Schema.decodeUnknownEffect(Resources)(
						yield* sql`DELETE FROM ${sql(StoredMetric.table)}
							WHERE id IN ${sql.in(metrics)}
							AND NOT EXISTS (SELECT 1 FROM metric_points WHERE metric_points.metric = metrics.id)
							RETURNING resource`
					),
					Struct.get('resource')
				)
			)
			return true
		}),
		saveMetrics: SqlSchema.findOne({
			Request: Schema.fromJsonString(Schema.Struct({identified: Schema.Boolean, metrics: Schema.Array(Schema.Json)})),
			Result: Schema.Struct({changed: Schema.Boolean}),
			execute: Effect.fnUntraced(function* (batch) {
				yield* saveResources(batch, '$.metrics')
				// A series is its sender, name, label set, kind and temporality, so a conflicting definition keeps its own points. An identified export's unit and monotonicity replace an anonymous one's, never the reverse.
				yield* sql`
						INSERT INTO metrics (resource, name, unit, kind, monotonic, temporality, attributes, identified)
						SELECT DISTINCT
							resources.id, arriving.value ->> 'name', arriving.value ->> 'unit', arriving.value ->> 'kind',
							arriving.value ->> 'monotonic', coalesce(arriving.value ->> 'temporality', 2), arriving.value ->> 'attributes',
							${batch} ->> 'identified'
						FROM json_each(${batch}, '$.metrics') AS arriving
						JOIN resources ON ${sender}
						WHERE true
						ON CONFLICT (resource, name, attributes, kind, temporality) DO UPDATE SET
							unit = excluded.unit, monotonic = excluded.monotonic, identified = excluded.identified
						WHERE excluded.identified AND NOT metrics.identified
					`
				// Points are snapshots: a retried export's point has its time already, so it is kept once. An identified point replaces an anonymous one at that time, never the reverse.
				return [
					{
						changed: Array.isReadonlyArrayNonEmpty(
							yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({metric: Schema.Int})))(
								yield* sql`
										INSERT INTO metric_points (metric, time, value, count, sum, min, max, bounds, buckets, identified)
										SELECT
											metrics.id, point.value ->> 'time', point.value ->> 'value',
											point.value ->> 'count', point.value ->> 'sum', point.value ->> 'min', point.value ->> 'max',
											coalesce(point.value ->> 'bounds', '[]'), coalesce(point.value ->> 'buckets', '[]'),
											${batch} ->> 'identified'
										FROM json_each(${batch}, '$.metrics') AS arriving
										JOIN resources ON ${sender}
										JOIN metrics ON metrics.resource = resources.id AND metrics.name = arriving.value ->> 'name'
											AND metrics.attributes = arriving.value ->> 'attributes' AND metrics.kind = arriving.value ->> 'kind'
											AND metrics.temporality = coalesce(arriving.value ->> 'temporality', 2)
										JOIN json_each(arriving.value, '$.points') AS point
										WHERE true
										ON CONFLICT (metric, time) DO UPDATE SET
											value = excluded.value, count = excluded.count, sum = excluded.sum, min = excluded.min,
											max = excluded.max, bounds = excluded.bounds, buckets = excluded.buckets, identified = excluded.identified
										WHERE excluded.identified AND NOT metric_points.identified
										RETURNING metric
									`
							)
						)
					}
				]
			})
		})
	}
}
