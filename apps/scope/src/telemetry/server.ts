import type {Cause, Equivalence} from 'effect'
import {
	Array,
	Boolean,
	Cache,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Order,
	Record,
	Schema,
	Scope,
	Stream,
	Struct,
	pipe
} from 'effect'

import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'
import {TimeFrame, timeFrameDuration} from '@deslop/runtime/shared/time'

import {
	AppName,
	CountedOperation,
	OperationTrace,
	Overview,
	RetainedService,
	ServiceName,
	Span,
	TelemetryError,
	TraceDetail,
	appName,
	rangeStart
} from './contract.ts'
import {diagnosticReads, UNAVAILABLE} from './diagnostics.ts'
import {migrations} from './migrations.ts'
import {effectiveRuntime} from './senders.ts'
import {diagnosis} from './shared.ts'
import {overviewOf} from './tree.ts'

import {Activity, Count, SLOTS} from '#activity/contract.ts'

// The home shows this many operations, a failed run counting as this many runs.
const BUSIEST = 30

export const asTelemetryError = Effect.mapError(
	(cause: SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError | TelemetryError) =>
		TelemetryError.make({cause, message: UNAVAILABLE})
)

// The tables and the live reads the page and the tools build on: what is stored, as the page watches it.
export class Telemetry extends Context.Service<Telemetry>()('@deslop/scope/telemetry/server/Telemetry', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient

		// The trace beside its root's sender, and the span where it broke.
		const traceFrom = sql`FROM traces JOIN resources AS root ON root.id = traces.resource`
		// Keep unrouted HTTP traces searchable, but scanners are not application operations.
		const operationTrace = sql`NOT traces.waits AND traces.name NOT LIKE '% (no route)'`
		// Nearest-rank latency has one definition for overview and measurement, including empty samples.
		const percentiles = sql`
			coalesce(json_extract(json_group_array(sample.duration ORDER BY sample.duration),
				'$[' || max(0, (count(*) + 1) / 2 - 1) || ']'), 0) AS p50Ms,
			coalesce(json_extract(json_group_array(sample.duration ORDER BY sample.duration),
				'$[' || max(0, (count(*) * 95 + 99) / 100 - 1) || ']'), 0) AS p95Ms
		`
		const OverviewRange = Schema.Struct({
			apps: Schema.fromJsonString(Schema.Record(ServiceName, AppName)),
			cutoff: Span.fields.start,
			settledBefore: Span.fields.start
		})
		const OperationQuery = Schema.Struct({
			...OverviewRange.fields,
			name: Schema.OptionFromNullOr(CountedOperation.fields.name)
		})
		function sample(query: typeof OperationQuery.Encoded) {
			return sql`
				senders AS MATERIALIZED (
					SELECT root.id, ${effectiveRuntime(sql, sql`root.service`, sql`root.runtime`)} AS runtime, apps.value AS app
					FROM resources AS root JOIN json_each(${query.apps}) AS apps ON apps.key = root.service
				), sample AS (
					SELECT traces.id AS arrival, traces.start, traces.duration,
						senders.app, senders.runtime, traces.name, traces.broken IS NOT NULL AS failed
					FROM traces JOIN senders ON senders.id = traces.resource
					WHERE ${operationTrace} AND traces.start >= ${query.cutoff}
					AND (traces.rooted OR traces.start < ${query.settledBefore})
					${Option.match(Option.fromNullOr(query.name), {
						onNone: () => sql``,
						onSome: name => sql`AND traces.name = ${name}`
					})}
				)`
		}
		const listOperationCounts = SqlSchema.findAll({
			Request: OperationQuery,
			Result: CountedOperation,
			execute: query => sql`
				WITH ${sample(query)}
				SELECT app, runtime, name, count(*) AS count, sum(failed) AS failures, max(start) AS latest, ${percentiles}
				FROM sample GROUP BY app, runtime, name ORDER BY min(start), min(arrival)
			`
		})
		const OperationKey = Schema.Struct(Struct.pick(CountedOperation.fields, ['app', 'runtime', 'name']))
		function operationKey(row: typeof OperationKey.Type) {
			return `${row.app.length}:${row.app}${row.runtime}:${row.name}`
		}
		const listKeptTraces = SqlSchema.findAll({
			Request: Schema.Struct({...OperationQuery.fields, picked: Schema.fromJsonString(Schema.Array(OperationKey))}),
			Result: Schema.Struct({
				...OperationKey.fields,
				...Struct.pick(OperationTrace.fields, ['id', 'duration', 'start']),
				...TraceDetail.fields
			}),
			execute: query => sql`
				WITH ${sample(query)}, picked AS MATERIALIZED (
					SELECT value ->> 'app' AS app, value ->> 'runtime' AS runtime, value ->> 'name' AS name
					FROM json_each(${query.picked})
				), ranked AS (
					SELECT sample.*,
						row_number() OVER (operation ORDER BY failed DESC, start DESC, duration DESC, arrival) AS failureRank,
						row_number() OVER (operation ORDER BY start DESC, arrival DESC) AS newestRank,
						row_number() OVER (operation ORDER BY duration DESC, start, arrival) AS slowestRank
					FROM picked JOIN sample USING (app, runtime, name)
					WINDOW operation AS (PARTITION BY sample.app, sample.runtime, sample.name)
				), candidates AS (
					SELECT *, failed AND failureRank <= 10 AS failure, newestRank <= 5 AS newest
					FROM ranked WHERE (failed AND failureRank <= 10) OR newestRank <= 5 OR slowestRank <= 20
				), kept AS (
					SELECT *, row_number() OVER (
						PARTITION BY app, runtime, name ORDER BY failure DESC, newest DESC, duration DESC, start, arrival
					) AS place FROM candidates
				)
				SELECT kept.app, kept.runtime, kept.name, lower(hex(traces.traceId)) AS id, kept.start, kept.duration,
					traces.label, broken.name AS broken, broken.error, broken.exception
				FROM kept JOIN traces ON traces.id = kept.arrival
				LEFT JOIN spans AS broken ON broken.trace = traces.id AND broken.span = traces.broken
				WHERE kept.place <= 20
				ORDER BY kept.duration DESC, kept.failure DESC, kept.start, kept.arrival
			`
		})
		const listRetainedServices = SqlSchema.findAll({
			Request: Schema.Struct({
				services: Schema.OptionFromNullOr(Schema.Array(ServiceName)),
				settledBefore: OverviewRange.fields.settledBefore
			}),
			Result: RetainedService,
			execute: query => sql`
				SELECT root.service, min(root.runtime = 'ci') AS ci, count(*) AS count, sum(traces.broken IS NOT NULL) AS failures
				${traceFrom}
				WHERE ${operationTrace} AND (traces.rooted OR traces.start < ${query.settledBefore})
				${Option.match(Option.fromNullOr(query.services), {
					onNone: () => sql``,
					onSome: services => sql`AND root.service IN ${sql.in(services)}`
				})}
				GROUP BY root.service
			`
		})

		// Count every settled operation before gathering examples. MCP chooses the page before gathering its examples.
		const readOverview = Effect.fn('Telemetry.readOverview')(function* (
			range: TimeFrame,
			serviceFilter: Option.Option<readonly ServiceName[]> = Option.none(),
			name: Option.Option<string> = Option.none(),
			pick: (groups: readonly CountedOperation[]) => {
				items: readonly CountedOperation[]
				last: Option.Option<CountedOperation>
			} = items => ({items, last: Option.none()})
		) {
			const now = yield* DateTime.now
			const settledBefore = DateTime.subtractDuration(now, Duration.minutes(1))
			const services = yield* listRetainedServices({services: serviceFilter, settledBefore})

			const query = {
				apps: Record.fromIterableWith(services, row => [row.service, appName(row.service)]),
				cutoff: rangeStart(range, now),
				name,
				settledBefore
			}
			const selection = pick(yield* listOperationCounts(query))

			const tracesByOperation = pipe(
				yield* Boolean.match(Array.isReadonlyArrayNonEmpty(selection.items), {
					onFalse: () => Effect.succeed([]),
					onTrue: () => listKeptTraces({...query, picked: selection.items})
				}),
				Array.map(row => ({
					key: operationKey(row),
					trace: {
						duration: row.duration,
						failure: Option.all({error: Option.some(diagnosis(row)), span: row.broken}),
						id: row.id,
						label: row.label,
						start: row.start
					}
				})),
				Array.groupBy(Struct.get('key'))
			)
			const operations = Array.flatMap(selection.items, operation => {
				const traces = Option.getOrUndefined(Record.get(tracesByOperation, operationKey(operation)))
				if (traces === undefined) return []
				return [{...operation, traces: Array.map(traces, Struct.get('trace'))}]
			})
			return {last: selection.last, overview: overviewOf(operations, services)}
		})
		const ActivityQuery = Schema.Struct({...OperationQuery.fields, slot: Schema.Finite})
		// The slot of a start: the range's slots are whole multiples of the slot length, counted from the epoch.
		const listAppSlots = SqlSchema.findAll({
			Request: ActivityQuery,
			Result: Schema.Struct({app: AppName, ...Count.fields}),
			execute: query => sql`
				WITH ${sample(query)}
				SELECT app, CAST(start / ${query.slot} AS INTEGER) AS at, count(*) AS runs, sum(failed) AS failures
				FROM sample GROUP BY app, at
			`
		})
		const OperationSlot = Schema.Struct({...OperationKey.fields, ...Count.fields, p50Ms: CountedOperation.fields.p50Ms})
		const listOperationSlots = SqlSchema.findAll({
			Request: ActivityQuery,
			Result: OperationSlot,
			execute: query => sql`
				WITH ${sample(query)}
				SELECT app, runtime, name, CAST(start / ${query.slot} AS INTEGER) AS at, count(*) AS runs,
					sum(failed) AS failures, ${percentiles}
				FROM sample GROUP BY app, runtime, name, at
			`
		})
		// The range as 60 slots of every app and of the busiest operations: those with the most failures first, ties by runs.
		const readActivity = Effect.fn('Telemetry.readActivity')(function* (range: TimeFrame) {
			const now = yield* DateTime.now
			const slot = Duration.toMillis(timeFrameDuration(range)) / SLOTS
			const first = Math.floor(DateTime.toEpochMillis(now) / slot) - (SLOTS - 1)
			const settledBefore = DateTime.subtractDuration(now, Duration.minutes(1))
			const query = {
				apps: Record.fromIterableWith(yield* listRetainedServices({services: Option.none(), settledBefore}), row => [
					row.service,
					appName(row.service)
				]),
				cutoff: DateTime.makeUnsafe(first * slot),
				name: Option.none<string>(),
				settledBefore,
				slot
			}
			function inRange(row: Count) {
				return row.at >= first && row.at < first + SLOTS
			}
			// The rows keep the fields that name them; the schema leaves those off the wire.
			return {
				apps: pipe(
					yield* listAppSlots(query),
					Array.filter(inRange),
					Array.groupBy(row => row.app),
					Record.toEntries,
					Array.map(entry => ({name: AppName.make(entry[0]), slots: entry[1]}))
				),
				end: now,
				first,
				operations: pipe(
					yield* listOperationSlots(query),
					Array.filter(inRange),
					Array.groupBy(row => operationKey(row)),
					Record.values,
					Array.map(rows => ({
						app: rows[0].app,
						failures: Number.sumAll(Array.map(rows, Struct.get('failures'))),
						name: rows[0].name,
						runs: Number.sumAll(Array.map(rows, Struct.get('runs'))),
						runtime: rows[0].runtime,
						slots: rows
					})),
					Array.sort(
						pipe(
							Order.flip(Order.Number),
							Order.mapInput((operation: {failures: number; runs: number}) => operation.failures),
							Order.combine(Order.mapInput(Order.flip(Order.Number), operation => operation.runs))
						)
					),
					Array.take(BUSIEST)
				),
				slot
			} satisfies Activity
		})
		// When a quiet frame's overview next changes without a write: its oldest trace leaves the frame, or a trace without a root settles a minute after it started.
		const listChanges = SqlSchema.findOne({
			Request: Schema.Struct(Struct.pick(OverviewRange.fields, ['cutoff', 'settledBefore'])),
			Result: Schema.Struct({
				oldest: Schema.OptionFromNullOr(Span.fields.start),
				unsettled: Schema.OptionFromNullOr(Span.fields.start)
			}),
			execute: query => sql`SELECT
				(SELECT min(start) FROM traces WHERE NOT waits AND start >= ${query.cutoff}) AS oldest,
				(SELECT min(start) FROM traces WHERE NOT waits AND NOT rooted AND start >= ${query.settledBefore}) AS unsettled`
		})
		// A wake-up at that moment, checked at least once a minute since a write can bring an earlier one.

		// Cache lookups may run in an RPC's scope; shared sources belong to this service instead.
		const serviceScope = yield* Effect.scope
		// What a range's watchers share: the read, run again on a write, when the oldest trace leaves the frame, or on a wake.
		function sharedRead<A, E>(
			range: TimeFrame,
			span: string,
			read: Effect.Effect<A, E>,
			same: Equivalence.Equivalence<A>,
			// Moments the read changes by itself, such as a slot of the range passing.
			wakes: Stream.Stream<void> = Stream.empty
		) {
			return pipe(
				// liveRead owns buffering and the cooldown; the shared stream replays its latest answer.
				Stream.merge(
					sql.reactive(['telemetry'], Effect.void),
					pipe(
						Effect.gen(function* () {
							const now = yield* DateTime.now
							const next = yield* listChanges({
								cutoff: rangeStart(range, now),
								settledBefore: DateTime.subtractDuration(now, Duration.minutes(1))
							})
							const deadlines = Array.getSomes([
								Option.map(next.oldest, DateTime.addDuration(timeFrameDuration(range))),
								Option.map(next.unsettled, DateTime.addDuration(Duration.minutes(1)))
							])
							if (!Array.isReadonlyArrayNonEmpty(deadlines)) {
								yield* Effect.sleep(Duration.minutes(1))
								return false
							}
							const at = Array.min(deadlines, DateTime.Order)
							const wait = pipe(
								DateTime.distance(now, at),
								Duration.sum(Duration.millis(1)),
								Duration.min(Duration.minutes(1))
							)
							yield* Effect.sleep(wait)
							return DateTime.isLessThanOrEqualTo(at, DateTime.addDuration(now, wait))
						}),
						Stream.fromEffectRepeat,
						Stream.filter(Function.identity)
					)
				),
				Stream.merge(wakes),
				liveRead(read),
				Stream.changesWith(same),
				Stream.mapError(cause => TelemetryError.make({cause, message: UNAVAILABLE})),
				Stream.withSpan(span, {attributes: {range, 'rpc.stream': true}}),
				Stream.share({capacity: 1, replay: 1, strategy: 'sliding'}),
				Effect.provideService(Scope.Scope, serviceScope)
			)
		}
		const overviews = yield* Cache.make({
			capacity: TimeFrame.literals.length,
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Telemetry.watch',
					Effect.map(readOverview(range), result => result.overview),
					Schema.toEquivalence(Overview)
				)
		})
		const activities = yield* Cache.make({
			capacity: TimeFrame.literals.length,
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Telemetry.watchActivity',
					readActivity(range),
					Schema.toEquivalence(Activity),
					// The 60 slots move on as each one passes, though nothing was written.
					Stream.fromEffectRepeat(
						Effect.gen(function* () {
							const slot = Duration.toMillis(timeFrameDuration(range)) / SLOTS
							yield* Effect.sleep(Duration.millis(slot - (DateTime.toEpochMillis(yield* DateTime.now) % slot) + 1))
						})
					)
				)
		})
		const diagnostics = yield* diagnosticReads(sql)
		return {
			...diagnostics,
			fragments: {...diagnostics.fragments, percentiles, traceFrom},
			readOverview,
			watch: (range: TimeFrame) => Stream.unwrap(Cache.get(overviews, range)),
			watchActivity: (range: TimeFrame) => Stream.unwrap(Cache.get(activities, range))
		}
	})
}) {
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'telemetry_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
