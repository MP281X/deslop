import type {Equivalence} from 'effect'
import {Array, Cache, Context, DateTime, Duration, Effect, Layer, Option, Schema, Scope, Stream} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'
import {DateTimeUtcFromFiniteMillis, TimeFrame, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {detailOf, listOf} from './compute.ts'
import type {MetricRow} from './compute.ts'
import {MetricDetail, MetricList, MetricQuery} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import {Attributes, ServiceName, TelemetryError, appName, ourService} from '#telemetry/contract.ts'
import {asTelemetryError} from '#telemetry/server.ts'

type MetricRowSchema = typeof MetricRowSchema.Type
// A metrics read takes the range and the last snapshot before it, since a counter's delta counts from where it stood.
const MetricRowSchema = Schema.Struct({
	attributes: Schema.fromJsonString(Attributes),
	bounds: Schema.fromJsonString(Schema.Array(Schema.Finite)),
	buckets: Schema.fromJsonString(Schema.Array(Schema.Finite)),
	count: Schema.OptionFromNullOr(Schema.Finite),
	kind: Schema.Literals([0, 1, 2]),
	max: Schema.OptionFromNullOr(Schema.Finite),
	metric: Schema.Int,
	min: Schema.OptionFromNullOr(Schema.Finite),
	monotonic: Schema.BooleanFromBit,
	name: Schema.String,
	service: ServiceName,
	sum: Schema.OptionFromNullOr(Schema.Finite),
	time: DateTimeUtcFromFiniteMillis,
	unit: Schema.String,
	value: Schema.OptionFromNullOr(Schema.Finite)
})

function rowsOf(rows: readonly MetricRowSchema[]): readonly MetricRow[] {
	return Array.filter(rows, row => ourService(row.service))
}

// The 60 slots of a range move on as each one passes, though nothing was written.
function wakesOf(range: TimeFrame) {
	return Stream.fromEffectRepeat(
		Effect.gen(function* () {
			const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
			yield* Effect.sleep(Duration.millis(slot - (DateTime.toEpochMillis(yield* DateTime.now) % slot) + 1))
		})
	)
}

export class Metrics extends Context.Service<Metrics>()('@deslop/scope/metrics/server/Metrics', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const listRows = SqlSchema.findAll({
			Request: Schema.Struct({cutoff: DateTimeUtcFromFiniteMillis, now: DateTimeUtcFromFiniteMillis}),
			Result: MetricRowSchema,
			execute: query => sql`
				WITH baseline AS (
					SELECT metric, max(time) AS time FROM metric_points
					WHERE time <= ${query.cutoff} GROUP BY metric
				)
				SELECT metrics.id AS metric, metrics.name, metrics.unit, metrics.kind, metrics.monotonic,
					metrics.attributes, resources.service, point.time, point.value, point.count, point.sum,
					point.min, point.max, point.bounds, point.buckets
				FROM metrics JOIN resources ON resources.id = metrics.resource
				JOIN metric_points AS point ON point.metric = metrics.id
				WHERE point.time > ${query.cutoff} AND point.time <= ${query.now}
				UNION ALL
				SELECT metrics.id AS metric, metrics.name, metrics.unit, metrics.kind, metrics.monotonic,
					metrics.attributes, resources.service, point.time, point.value, point.count, point.sum,
					point.min, point.max, point.bounds, point.buckets
				FROM metrics JOIN resources ON resources.id = metrics.resource
				JOIN baseline ON baseline.metric = metrics.id
				JOIN metric_points AS point ON point.metric = metrics.id AND point.time = baseline.time
				WHERE point.time <= ${query.now}
				ORDER BY metric, time
			`
		})
		// Every read shares the tables' writes and the range's passing slots.
		const serviceScope = yield* Effect.scope
		function sharedRead<A, E>(
			range: TimeFrame,
			span: string,
			read: Effect.Effect<A, E>,
			same: Equivalence.Equivalence<A>
		) {
			return Stream.merge(sql.reactive(['telemetry'], Effect.void), wakesOf(range)).pipe(
				liveRead(read),
				Stream.changesWith(same),
				Stream.mapError(cause =>
					TelemetryError.make({cause: Option.some(cause), message: 'Telemetry is unavailable.'})
				),
				Stream.withSpan(span, {attributes: {range, 'rpc.stream': true}}),
				Stream.share({capacity: 1, replay: 1, strategy: 'sliding'}),
				Effect.provideService(Scope.Scope, serviceScope)
			)
		}
		const lists = yield* Cache.make({
			capacity: TimeFrame.literals.length,
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Metrics.watch',
					Effect.gen(function* () {
						const now = yield* DateTime.now
						const cutoff = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
						return listOf(rowsOf(yield* listRows({cutoff, now})), DateTime.toEpochMillis(cutoff))
					}).pipe(asTelemetryError),
					Schema.toEquivalence(MetricList)
				)
		})
		const details = yield* Cache.make({
			capacity: 64,
			lookup: (key: string) =>
				sharedRead(
					Schema.decodeSync(Schema.fromJsonString(MetricQuery))(key).range,
					'Metrics.read',
					Effect.gen(function* () {
						const query = Schema.decodeSync(Schema.fromJsonString(MetricQuery))(key)
						const {app, name, range} = query
						const now = yield* DateTime.now
						const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
						const first = Math.floor(DateTime.toEpochMillis(now) / slot) - (SLOTS - 1)
						const cutoff = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
						const rows = Array.filter(
							rowsOf(yield* listRows({cutoff, now})),
							row => row.name === name && appName(row.service) === app
						)
						return detailOf(rows, {app, name}, now, first, slot)
					}).pipe(asTelemetryError),
					Schema.toEquivalence(MetricDetail)
				)
		})
		return {
			metric: (query: MetricQuery) =>
				Stream.unwrap(Cache.get(details, Schema.encodeSync(Schema.fromJsonString(MetricQuery))(query))),
			metrics: (range: TimeFrame) => Stream.unwrap(Cache.get(lists, range))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
