import type {Equivalence} from 'effect'
import {Array, Clock, Context, DateTime, Duration, Effect, Layer, Option, RcMap, Schema, Stream, Struct} from 'effect'

import type {Statement} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {DateTimeUtcFromFiniteMillis, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import type {MetricWindow} from './compute.ts'
import {detailOf, listOf, seriesOf, windowOf} from './compute.ts'
import type {MetricQuery} from './contract.ts'
import {MetricDetail, MetricList, StoredMetric, StoredMetricPoint} from './contract.ts'

import {AppName, Runtime, ServiceName, TelemetryError, appName, ourService} from '#telemetry/contract.ts'
import {sharedTail, slotWake} from '#telemetry/live.ts'
import {asTelemetryError} from '#telemetry/server.ts'

export type MetricRowSchema = typeof MetricRowSchema.Type
// A metrics read takes the range and the last snapshot before it, since a counter's delta counts from where it stood.
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row the metric arithmetic reads once in place.
export const MetricRowSchema = Schema.Struct({
	...Struct.pick(StoredMetric.fields, ['attributes', 'identified', 'kind', 'monotonic', 'name', 'temporality', 'unit']),
	...Struct.pick(StoredMetricPoint.fields, ['bounds', 'buckets', 'count', 'max', 'min', 'sum', 'time', 'value']),
	metric: Schema.Int,
	resource: Schema.Int,
	runtime: Runtime,
	service: ServiceName
})

// The instants a window's reads bound their points by.
function boundsOf(window: MetricWindow) {
	return {cutoff: DateTime.makeUnsafe(window.cutoff), now: DateTime.makeUnsafe(window.now)}
}

function rowsOf(rows: readonly MetricRowSchema[]) {
	return Array.filter(rows, row => ourService(row.service))
}

export class MetricReads extends Context.Service<MetricReads>()('@deslop/scope/metrics/server/MetricReads', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const columns = sql`
			metrics.id AS metric, metrics.resource, metrics.name, metrics.unit, metrics.kind, metrics.monotonic, metrics.identified,
			metrics.temporality, metrics.attributes, resources.service, resources.runtime, point.time, point.value, point.count, point.sum,
			point.min, point.max, point.bounds, point.buckets
		`
		// Seek one baseline per active cumulative series, then walk its points in time order.
		function points(query: {cutoff: number; now: number}, filter: Statement.Fragment) {
			return sql`
				SELECT ${columns}
				FROM metrics JOIN resources ON resources.id = metrics.resource
				CROSS JOIN metric_points AS point ON point.metric = metrics.id
				WHERE ${filter} AND point.time <= ${query.now}
				AND point.time >= CASE WHEN metrics.kind != 1 AND metrics.temporality = 2 THEN coalesce((
					SELECT time FROM metric_points WHERE metric = metrics.id AND time <= ${query.cutoff}
					ORDER BY time DESC LIMIT 1
				), ${query.cutoff}) ELSE ${query.cutoff} END
				AND EXISTS (
					SELECT 1 FROM metric_points WHERE metric = metrics.id AND time > ${query.cutoff} AND time <= ${query.now}
				)
				ORDER BY metrics.id, point.time
			`
		}
		const listRows = SqlSchema.findAll({
			Request: Schema.Struct({cutoff: DateTimeUtcFromFiniteMillis, now: DateTimeUtcFromFiniteMillis}),
			Result: MetricRowSchema,
			execute: query => points(query, sql`1 = 1`)
		})
		function named(query: {readonly app: string; readonly name: string}) {
			return sql`metrics.name = ${query.name} AND resources.service IN ${sql.in(
				Array.flatMap(['', '@deslop/'], prefix =>
					Array.map(['', '-server', '-client', '-ios'], suffix => `${prefix}${query.app}${suffix}`)
				)
			)}`
		}
		const detailRows = SqlSchema.findAll({
			Request: Schema.Struct({
				app: AppName,
				cutoff: DateTimeUtcFromFiniteMillis,
				name: Schema.String,
				now: DateTimeUtcFromFiniteMillis
			}),
			Result: MetricRowSchema,
			execute: query => points(query, named(query))
		})
		// What a metric is outside the range, by the precedence the reads apply: an identified definition, then the newest.
		const definitions = SqlSchema.findAll({
			Request: Schema.Struct({app: AppName, name: Schema.String}),
			Result: Schema.Struct({...Struct.pick(StoredMetric.fields, ['kind', 'monotonic', 'unit']), service: ServiceName}),
			execute: query => sql`
				SELECT metrics.kind, metrics.monotonic, metrics.unit, resources.service
				FROM metrics JOIN resources ON resources.id = metrics.resource
				WHERE ${named(query)}
				ORDER BY metrics.identified DESC, (SELECT max(time) FROM metric_points WHERE metric = metrics.id) DESC, metrics.id DESC
			`
		})
		// Every read shares the tables' writes and the range's passing slots.
		function sharedRead<A, E>(
			range: TimeFrame,
			span: string,
			read: Effect.Effect<A, E>,
			same: Equivalence.Equivalence<A>
		) {
			return sql
				.reactive(['metrics'], Effect.void)
				.pipe(Stream.merge(slotWake(range)), liveRead(read), sharedTail({range, same, span}))
		}
		const lists = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Metrics.watch',
					asTelemetryError(
						Effect.gen(function* () {
							const window = windowOf(yield* Clock.currentTimeMillis, Duration.toMillis(TIME_FRAME_DURATIONS[range]))
							return listOf(seriesOf(rowsOf(yield* listRows(boundsOf(window))), window.cutoff))
						})
					),
					Schema.toEquivalence(MetricList)
				)
		})
		const details = yield* RcMap.make({
			lookup: (query: MetricQuery) =>
				sharedRead(
					query.range,
					'Metrics.read',
					asTelemetryError(
						Effect.gen(function* () {
							const window = windowOf(
								yield* Clock.currentTimeMillis,
								Duration.toMillis(TIME_FRAME_DURATIONS[query.range])
							)
							const series = seriesOf(
								Array.filter(
									rowsOf(yield* detailRows({...boundsOf(window), app: query.app, name: query.name})),
									row => row.name === query.name && appName(row.service) === query.app
								),
								window.cutoff
							)
							const defined = Array.isReadonlyArrayEmpty(series)
								? Array.findFirst(yield* definitions({app: query.app, name: query.name}), row =>
										ourService(row.service)
									)
								: Option.none()
							const detail = detailOf(series, query, window, defined)
							if (Option.isNone(detail)) {
								return yield* TelemetryError.make({
									message: `${query.app} keeps no metric named ${query.name}: list_metrics names the ones it reports.`
								})
							}
							return detail.value
						})
					),
					Schema.toEquivalence(MetricDetail)
				)
		})
		return {
			metric: (query: MetricQuery) => Stream.unwrap(RcMap.get(details, query)),
			metrics: (range: TimeFrame) => Stream.unwrap(RcMap.get(lists, range))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
