import type {Cause, Equivalence} from 'effect'
import {
	Number,
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	MutableList,
	Option,
	Order,
	Predicate,
	RcMap,
	Record,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {
	AppName,
	CountedOperation,
	OperationKey,
	OperationTrace,
	Overview,
	RetainedOperations,
	RetainedService,
	ServiceName,
	Span,
	TelemetryError,
	traceDetailFields,
	appName
} from './contract.ts'
import {diagnosticReads, UNAVAILABLE} from './diagnostics.ts'
import {sharedTail, slotWake} from './live.ts'
import {migrations} from './migrations.ts'
import {effectiveRuntime} from './senders.ts'
import {diagnosis} from './shared.ts'
import {appTotals, overviewOf} from './tree.ts'

import {ActivityOverview, Count, OperationCount, SLOTS} from '#activity/contract.ts'

// The home shows this many operations, a failed run counting as this many runs.
const BUSIEST = 30

export const asTelemetryError = Effect.mapError(
	(cause: SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError | TelemetryError) =>
		Predicate.isTagged(cause, 'TelemetryError')
			? cause
			: TelemetryError.make({cause: Option.some(cause), message: UNAVAILABLE})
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
					-- Keep the start/name range seek outside the sender lookup, even after ANALYZE.
					FROM traces CROSS JOIN senders ON senders.id = traces.resource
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
		// The operations a query picks, encoded from the counted rows as SQL reads them.
		const PickedOperation = Schema.Struct(OperationKey.fields)
		const listKeptTraces = SqlSchema.findAll({
			Request: Schema.Struct({...OperationQuery.fields, picked: Schema.fromJsonString(Schema.Array(PickedOperation))}),
			Result: Schema.Struct({
				...OperationKey.fields,
				...Struct.pick(OperationTrace.fields, ['id', 'duration', 'start']),
				...traceDetailFields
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
					FROM sample CROSS JOIN picked USING (app, runtime, name)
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
				FROM kept CROSS JOIN traces ON traces.id = kept.arrival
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
				WITH pending AS (
					SELECT resource, count(*) AS runs, sum(broken IS NOT NULL) AS failures
					FROM traces INDEXED BY traces_by_start WHERE ${operationTrace} AND NOT rooted AND start >= ${query.settledBefore}
					GROUP BY resource
				)
				SELECT root.service, sum(kept.runs - coalesce(pending.runs, 0)) AS count,
					sum(kept.failures - coalesce(pending.failures, 0)) AS failures
				FROM ${sql(RetainedOperations.table)} AS kept JOIN resources AS root ON root.id = kept.resource
				LEFT JOIN pending USING (resource)
				WHERE kept.runs > coalesce(pending.runs, 0)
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
			const services = RetainedService.ours(yield* listRetainedServices({services: serviceFilter, settledBefore}))

			const query = {
				apps: Record.fromIterableWith(services, row => [row.service, appName(row.service)]),
				cutoff: DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range]),
				name,
				settledBefore
			}
			const selection = pick(yield* listOperationCounts(query))

			const kept = Array.map(
				yield* Array.isReadonlyArrayNonEmpty(selection.items)
					? listKeptTraces({...query, picked: selection.items})
					: Effect.succeed([]),
				row => ({
					key: OperationKey.of(row),
					trace: OperationTrace.make({
						duration: row.duration,
						failure: Option.all({error: Option.some(diagnosis(row)), span: row.broken}),
						id: row.id,
						label: row.label,
						start: row.start
					})
				})
			)
			// Each operation's kept traces in the order SQL ranked them.
			const tracesByOperation = OperationKey.group(kept, Struct.get('key'), Struct.get('trace'))
			return {last: selection.last, overview: overviewOf(selection.items, tracesByOperation, services)}
		})
		const ActivityQuery = Schema.Struct({...OperationQuery.fields, slot: Schema.Finite})
		// The slot of a start: the range's slots are whole multiples of the slot length, counted from the epoch.
		const listOperationSlots = SqlSchema.findAll({
			Request: ActivityQuery,
			Result: Schema.Struct({...OperationKey.fields, ...OperationCount.fields}),
			execute: query => sql`
				WITH ${sample(query)}
				SELECT app, runtime, name, CAST(start / ${query.slot} AS INTEGER) AS at, count(*) AS runs, sum(failed) AS failures, ${percentiles}
				FROM sample GROUP BY app, runtime, name, at
			`
		})
		// The range as 60 slots of every app and of the busiest operations: those with the most failures first, ties by runs.
		const readActivity = Effect.fnUntraced(function* (range: TimeFrame) {
			const now = yield* DateTime.now
			const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
			const first = Math.floor(DateTime.toEpochMillis(now) / slot) - Number.decrement(SLOTS)
			const settledBefore = DateTime.subtractDuration(now, Duration.minutes(1))
			// Sum every operation in the same read before limiting the chart to the busiest.
			const slots = Array.filter(
				yield* listOperationSlots({
					apps: Record.fromIterableWith(
						RetainedService.ours(yield* listRetainedServices({services: Option.none(), settledBefore})),
						row => [row.service, appName(row.service)]
					),
					cutoff: DateTime.makeUnsafe(first * slot),
					name: Option.none<string>(),
					settledBefore,
					slot
				}),
				row => row.at >= first && row.at < first + SLOTS
			)
			// Keep first appearance as the tie-breaker when two operations have the same counts.
			const byOperation = MutableHashMap.empty<OperationKey, MutableList.MutableList<OperationCount>>()
			for (const row of slots) {
				MutableHashMap.modifyAt(byOperation, OperationKey.of(row), existing => {
					const counts = Option.getOrElse(existing, MutableList.make<OperationCount>)
					MutableList.append(
						counts,
						OperationCount.make({at: row.at, failures: row.failures, p95Ms: row.p95Ms, runs: row.runs})
					)
					return Option.some(counts)
				})
			}
			return ActivityOverview.make({
				apps: pipe(slots, Array.groupBy(Struct.get('app')), Record.values, Array.map(appTotals)),
				first,
				operations: pipe(
					byOperation,
					Array.fromIterable,
					Array.map(group => {
						const counts = MutableList.toArray(group[1])
						return {
							...Count.Total.combineAll(counts),
							...Struct.pick(group[0], ['app', 'name', 'runtime']),
							slots: counts
						}
					}),
					Array.sort(
						pipe(
							Order.flip(Order.Number),
							Order.mapInput((operation: {failures: number; runs: number}) => operation.failures),
							Order.combine(Order.mapInput(Order.flip(Order.Number), operation => operation.runs))
						)
					),
					Array.take(BUSIEST),
					Array.map(operation => Struct.omit(operation, ['failures', 'runs']))
				),
				slot
			})
		})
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
		// What a range's watchers share: the read, run again on a write, when the oldest trace leaves the frame, or on a wake.
		function sharedRead<A, E>(
			range: TimeFrame,
			span: string,
			read: Effect.Effect<A, E>,
			same: Equivalence.Equivalence<A>,
			// Moments the read changes by itself, such as a slot of the range passing.
			wakes: Stream.Stream<void> = Stream.empty
		) {
			return Stream.merge(
				sql.reactive(['traces'], Effect.void),
				// A wake-up at the moment the oldest trace leaves the frame or a trace settles, checked at least once a minute since a write can bring an earlier one.
				Effect.gen(function* () {
					const now = yield* DateTime.now
					const next = yield* listChanges({
						cutoff: DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range]),
						settledBefore: DateTime.subtractDuration(now, Duration.minutes(1))
					})
					const deadlines = Array.getSomes([
						Option.map(next.oldest, DateTime.addDuration(TIME_FRAME_DURATIONS[range])),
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
				}).pipe(Stream.fromEffectRepeat, Stream.filter(Function.identity))
			).pipe(
				// liveRead owns buffering and the cooldown; the shared stream replays its latest answer.
				Stream.merge(wakes),
				liveRead(read),
				sharedTail({range, same, span})
			)
		}
		const overviews = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Telemetry.watch',
					Effect.map(readOverview(range), Struct.get('overview')),
					Schema.toEquivalence(Overview)
				)
		})
		const activities = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				sharedRead(
					range,
					'Telemetry.watchActivity',
					readActivity(range),
					Schema.toEquivalence(ActivityOverview),
					slotWake(range)
				)
		})
		const diagnostics = yield* diagnosticReads(sql)
		return {
			...diagnostics,
			fragments: {...diagnostics.fragments, percentiles, traceFrom},
			readOverview,
			watch: (range: TimeFrame) => Stream.unwrap(RcMap.get(overviews, range)),
			watchActivity: (range: TimeFrame) => Stream.unwrap(RcMap.get(activities, range))
		}
	})
}) {
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'telemetry_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
