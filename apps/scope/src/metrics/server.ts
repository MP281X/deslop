import type {Equivalence} from 'effect'
import {
	Array,
	Clock,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	RcMap,
	Schema,
	Stream,
	Struct,
	flow,
	pipe
} from 'effect'

import type {Statement} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {AppName, TelemetryError} from '@deslop/runtime/shared/activity'
import {liveRead} from '@deslop/runtime/shared/live-read'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {DateTimeUtcFromFiniteMillis, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {detailOf, listOf, seriesOf, slotOf, windowOf} from './compute.ts'
import type {MetricQuery} from './contract.ts'
import {MetricDetail, MetricList, StoredMetric, StoredMetricPoint} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import {ServiceName, StoredResource, ourService} from '#telemetry/contract.ts'
import type {ReadFailure} from '#telemetry/diagnostics.ts'
import {paceOf, sharedTail, slotWake} from '#telemetry/live.ts'
import {readablePoint} from '#telemetry/numbers.ts'
import {asTelemetryError} from '#telemetry/server.ts'
import {slotJournal, type SlotBounds} from '#telemetry/slots.ts'

function columnOf<S extends Schema.Constraint>(item: S) {
	return Schema.fromJsonString(Schema.Array(item))
}

const Readings = columnOf(Schema.OptionFromNullOr(Schema.Finite))

export type MetricRowSchema = typeof MetricRowSchema.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row the metric arithmetic reads once in place.
export const MetricRowSchema = Schema.Struct({
	...Struct.pick(StoredMetric.fields, ['attributes', 'identified', 'kind', 'monotonic', 'name', 'temporality', 'unit']),
	bounds: columnOf(Schema.Array(Schema.Finite)),
	buckets: columnOf(Schema.Array(Schema.Finite)),
	counts: Readings,
	level: Schema.OptionFromNullOr(Schema.Finite),
	maxes: Readings,
	metric: Schema.Int,
	mins: Readings,
	readings: Schema.Int,
	resource: Schema.Int,
	runtime: StoredResource.fields.runtime,
	service: ServiceName,
	sums: Readings,
	time: StoredMetricPoint.fields.time,
	times: columnOf(Schema.Finite),
	values: Readings
})

export type ReadableRow = typeof ReadableRow.Type
// A series' slot of another shape than its kind's is left out, and said so once, when the slot is read.
export const ReadableRow = Schema.OptionFromUndefinedOr(MetricRowSchema).pipe(
	Schema.catchDecoding(issue =>
		Effect.as(Effect.logWarning('A metric series could not be read and is left out', issue), Option.some(Option.none()))
	)
)

// The series of a range, as its reads take them: the slot it starts in is read from the range's start, the others are kept.
const openSeries = Effect.fnUntraced(function* (
	sql: SqlClient.SqlClient,
	openSlots: Effect.Success<ReturnType<typeof slotJournal>>,
	range: TimeFrame,
	chosen: (slot: {readonly from: number; readonly until: number}) => Statement.Fragment
) {
	const length = Duration.toMillis(TIME_FRAME_DURATIONS[range])
	// Most intervals report that nothing happened and add nothing: SQL counts them and hands over the others.
	const adds = sql`FILTER (WHERE metrics.kind = 1 OR metrics.temporality != 1 OR coalesce(point.value, point.count, 1) != 0)`
	// A point nothing can read is left out, not the whole slot with it, and nothing counts from it.
	const readable = readablePoint(sql)
	const seriesIn = SqlSchema.findAll({
		Request: Schema.Struct({from: DateTimeUtcFromFiniteMillis, until: DateTimeUtcFromFiniteMillis}),
		Result: ReadableRow,
		// A running total counts from its last point before the slot. The unique index on a series and its time keeps the columns in order.
		execute: query => sql`
			SELECT metrics.id AS metric, metrics.resource, metrics.name, metrics.unit, metrics.kind, metrics.monotonic,
				metrics.identified, metrics.temporality, metrics.attributes, resources.service, resources.runtime,
				-- Beside a lone max(), a plain column reads the row it came from.
				max(point.time) AS time, point.value AS level,
				count(point.value) FILTER (WHERE point.time >= ${query.from}) AS readings,
				json_group_array(point.time) ${adds} AS times, json_group_array(point.value) ${adds} AS "values",
				json_group_array(point.count) ${adds} AS counts, json_group_array(point.sum) ${adds} AS sums,
				json_group_array(point.min) ${adds} AS mins, json_group_array(point.max) ${adds} AS maxes,
				json_group_array(json(point.bounds)) ${adds} AS bounds, json_group_array(json(point.buckets)) ${adds} AS buckets
			FROM metrics JOIN resources ON resources.id = metrics.resource
			CROSS JOIN metric_points AS point ON point.metric = metrics.id
			WHERE ${chosen(query)} AND point.time < ${query.until}
			AND ${readable}
			AND point.time >= CASE WHEN metrics.kind != 1 AND metrics.temporality = 2 THEN coalesce((
				SELECT time FROM metric_points AS point WHERE metric = metrics.id AND time < ${query.from} AND ${readable}
				ORDER BY time DESC LIMIT 1
			), ${query.from}) ELSE ${query.from} END
			GROUP BY metrics.id HAVING max(point.time) >= ${query.from}
		`
	})
	const readSlot = Effect.fnUntraced(function* (bounds: SlotBounds) {
		return pipe(
			yield* seriesIn({
				from: bounds.from,
				// A fast clock's point counts once its time has come.
				until: Option.getOrElse(
					bounds.until,
					Function.constant(DateTime.addDuration(yield* DateTime.now, Duration.millis(1)))
				)
			}),
			Array.getSomes,
			Array.filter(row => ourService(row.service)),
			Array.map(row => slotOf(row, bounds.at, DateTime.toEpochMillis(bounds.from)))
		)
	})
	const readSlots = yield* openSlots(length / SLOTS, readSlot)
	return {
		read: Effect.gen(function* () {
			const window = windowOf(yield* Clock.currentTimeMillis, length)
			const starting = yield* readSlot({
				at: window.first,
				from: DateTime.makeUnsafe(window.cutoff),
				until: Option.some(DateTime.makeUnsafe(Number.increment(window.first) * window.slot))
			})
			const kept = yield* readSlots(Number.increment(window.first), window.first + Number.decrement(window.slots))
			return {series: seriesOf([...starting, ...Array.flatten(kept)]), window}
		})
	}
})

export class MetricReads extends Context.Service<MetricReads>()('@deslop/scope/metrics/server/MetricReads', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		function named(query: {readonly app: string; readonly name: string}) {
			return sql`metrics.name = ${query.name} AND resources.service IN ${sql.in(
				Array.flatMap(['', '@deslop/'], prefix =>
					Array.map(['', '-server', '-client', '-ios'], suffix => `${prefix}${query.app}${suffix}`)
				)
			)}`
		}
		// What a metric is outside the range, by the precedence the reads apply: an identified definition, then the newest.
		const definitionOf = flow(
			SqlSchema.findAll({
				Request: Schema.Struct({app: AppName, name: Schema.String}),
				Result: Schema.Struct({
					...Struct.pick(StoredMetric.fields, ['kind', 'monotonic', 'unit']),
					service: ServiceName
				}),
				execute: query => sql`
				SELECT metrics.kind, metrics.monotonic, metrics.unit, resources.service
				FROM metrics JOIN resources ON resources.id = metrics.resource
				WHERE ${named(query)}
				ORDER BY metrics.identified DESC, (SELECT max(time) FROM metric_points WHERE metric = metrics.id) DESC, metrics.id DESC
			`
			}),
			Effect.map(Array.findFirst(row => ourService(row.service)))
		)
		const openSlots = yield* slotJournal(sql, 'metrics')
		// Every read shares the tables' writes and the range's passing slots, and runs no sooner than its pace.
		function sharedRead<A, E extends ReadFailure>(options: {
			readonly range: TimeFrame
			readonly read: Effect.Effect<A, E>
			readonly same: Equivalence.Equivalence<A>
			readonly span: string
		}) {
			return sql
				.reactive(['metrics'], Effect.void)
				.pipe(Stream.merge(slotWake(options.range)), liveRead(options.read, paceOf(options.range)), sharedTail(options))
		}
		// What was just left stays read for a while, so going back to it starts from what it held.
		const lists = yield* RcMap.make({
			idleTimeToLive: '1 minute',
			lookup: Effect.fnUntraced(function* (range: TimeFrame) {
				const opened = yield* openSeries(
					sql,
					openSlots,
					range,
					// Most series kept are of senders long gone, so the points name those that reported.
					slot => sql`metrics.id IN (
						SELECT metric FROM metric_points INDEXED BY metric_points_by_time WHERE time >= ${slot.from} AND time < ${slot.until}
					)`
				)
				return yield* sharedRead({
					range,
					read: asTelemetryError(Effect.map(opened.read, flow(Struct.get('series'), listOf))),
					same: Schema.toEquivalence(MetricList),
					span: 'Metrics.watch'
				})
			})
		})
		const details = yield* RcMap.make({
			idleTimeToLive: '1 minute',
			lookup: Effect.fnUntraced(function* (query: MetricQuery) {
				const opened = yield* openSeries(sql, openSlots, query.range, () => named(query))
				const read = Effect.gen(function* () {
					const found = yield* opened.read
					const defined = yield* Array.isReadonlyArrayEmpty(found.series) ? definitionOf(query) : Effect.succeedNone
					const detail = detailOf(found.series, query, found.window, defined)
					if (Option.isNone(detail)) {
						return yield* TelemetryError.make({
							message: `${query.app} keeps no metric named ${query.name}: list_metrics names the ones it reports.`
						})
					}
					return detail.value
				})
				return yield* sharedRead({
					range: query.range,
					read: asTelemetryError(read),
					same: Schema.toEquivalence(MetricDetail),
					span: 'Metrics.read'
				})
			})
		})
		return {
			metric: (query: MetricQuery) => Stream.unwrap(RcMap.get(details, query)),
			metrics: (range: TimeFrame) => Stream.unwrap(RcMap.get(lists, range))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
