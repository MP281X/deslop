import type {Equivalence} from 'effect'
import {Array, Context, DateTime, Duration, Effect, Layer, RcMap, Schema, Stream, Struct} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {DateTimeUtcFromFiniteMillis, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {detailOf, listOf, seriesOf} from './compute.ts'
import type {MetricQuery} from './contract.ts'
import {MetricDetail, MetricList, StoredMetric, StoredMetricPoint} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import {AppName, ServiceName, appName, ourService} from '#telemetry/contract.ts'
import {sharedTail, slotWake} from '#telemetry/live.ts'
import {asTelemetryError} from '#telemetry/server.ts'

type MetricRowSchema = typeof MetricRowSchema.Type
// A metrics read takes the range and the last snapshot before it, since a counter's delta counts from where it stood.
const MetricRowSchema = Schema.Struct({
	...Struct.pick(StoredMetric.fields, ['attributes', 'kind', 'monotonic', 'name', 'temporality', 'unit']),
	...Struct.pick(StoredMetricPoint.fields, ['bounds', 'buckets', 'count', 'max', 'min', 'sum', 'time', 'value']),
	metric: Schema.Int,
	service: ServiceName
})

function rowsOf(rows: readonly MetricRowSchema[]) {
	return Array.filter(rows, row => ourService(row.service))
}

export class MetricReads extends Context.Service<MetricReads>()('@deslop/scope/metrics/server/MetricReads', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const columns = sql`
			metrics.id AS metric, metrics.name, metrics.unit, metrics.kind, metrics.monotonic,
			metrics.temporality, metrics.attributes, resources.service, point.time, point.value, point.count, point.sum,
			point.min, point.max, point.bounds, point.buckets
		`
		const listRows = SqlSchema.findAll({
			Request: Schema.Struct({cutoff: DateTimeUtcFromFiniteMillis, now: DateTimeUtcFromFiniteMillis}),
			Result: MetricRowSchema,
			execute: query => sql`
				WITH baseline AS (
					SELECT metric, max(time) AS time FROM metric_points
					WHERE time <= ${query.cutoff} GROUP BY metric
				)
				SELECT ${columns}
				FROM metrics JOIN resources ON resources.id = metrics.resource
				JOIN metric_points AS point ON point.metric = metrics.id
				WHERE point.time > ${query.cutoff} AND point.time <= ${query.now}
				UNION ALL
				SELECT ${columns}
				FROM metrics JOIN resources ON resources.id = metrics.resource
				JOIN baseline ON baseline.metric = metrics.id
				JOIN metric_points AS point ON point.metric = metrics.id AND point.time = baseline.time
				WHERE point.time <= ${query.now}
				ORDER BY metric, time
			`
		})
		// The same rows for one metric of one app's possible senders: its series are chosen first, so no other series' points are read; `appName` still decides which senders are the app.
		const detailRows = SqlSchema.findAll({
			Request: Schema.Struct({
				app: AppName,
				cutoff: DateTimeUtcFromFiniteMillis,
				name: Schema.String,
				now: DateTimeUtcFromFiniteMillis
			}),
			Result: MetricRowSchema,
			execute: query => sql`
				WITH eligible AS (
					SELECT metrics.id FROM metrics JOIN resources ON resources.id = metrics.resource
					WHERE metrics.name = ${query.name} AND resources.service IN ${sql.in(
						Array.flatMap(['', '@deslop/'], prefix =>
							Array.map(['', '-server', '-client', '-ios'], suffix => `${prefix}${query.app}${suffix}`)
						)
					)}
				), baseline AS (
					SELECT metric, max(time) AS time FROM metric_points
					WHERE metric IN (SELECT id FROM eligible) AND time <= ${query.cutoff} GROUP BY metric
				)
				SELECT ${columns}
				FROM metrics JOIN resources ON resources.id = metrics.resource
				JOIN metric_points AS point ON point.metric = metrics.id
				WHERE metrics.id IN (SELECT id FROM eligible) AND point.time > ${query.cutoff} AND point.time <= ${query.now}
				UNION ALL
				SELECT ${columns}
				FROM metrics JOIN resources ON resources.id = metrics.resource
				JOIN baseline ON baseline.metric = metrics.id
				JOIN metric_points AS point ON point.metric = metrics.id AND point.time = baseline.time
				WHERE point.time <= ${query.now}
				ORDER BY metric, time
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
				.reactive(['telemetry'], Effect.void)
				.pipe(Stream.merge(slotWake(range)), liveRead(read), sharedTail({range, same, span}))
		}
		const lists = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Metrics.watch',
					asTelemetryError(
						Effect.gen(function* () {
							const now = yield* DateTime.now
							const cutoff = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
							return listOf(seriesOf(rowsOf(yield* listRows({cutoff, now}))), DateTime.toEpochMillis(cutoff))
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
							const now = yield* DateTime.now
							const slot = Duration.toMillis(TIME_FRAME_DURATIONS[query.range]) / SLOTS
							const cutoff = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[query.range])
							return detailOf(
								seriesOf(
									Array.filter(
										rowsOf(yield* detailRows({app: query.app, cutoff, name: query.name, now})),
										row => row.name === query.name && appName(row.service) === query.app
									)
								),
								{app: query.app, name: query.name},
								Math.floor(DateTime.toEpochMillis(now) / slot) - (SLOTS - 1),
								slot
							)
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
