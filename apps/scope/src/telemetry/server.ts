import type {Cause, Equivalence} from 'effect'
import {
	Number,
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	HashMap,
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
	Tuple,
	pipe
} from 'effect'

import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {liveRead} from '@deslop/runtime/shared/live-read'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {DurationFromFiniteMillis, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {
	AppName,
	CountedOperation,
	OperationKey,
	OperationTrace,
	Overview,
	RetainedOperations,
	RetainedService,
	Runtime,
	ServiceName,
	Span,
	TelemetryError,
	traceDetailFields,
	appName
} from './contract.ts'
import {diagnosticReads, UNAVAILABLE} from './diagnostics.ts'
import {paceOf, sharedTail, slotWake} from './live.ts'
import {migrations} from './migrations.ts'
import {effectiveRuntime} from './senders.ts'
import {
	BASELINE_DAYS,
	BASELINE_MIN_SAMPLES,
	OPERATION_STATE_RANK,
	classifyOperationState,
	diagnosis,
	failureMessage,
	rollupAppState
} from './shared.ts'
import {appTotals, overviewOf} from './tree.ts'

import {
	ActivityOverview,
	Count,
	History,
	HistoryApp,
	HistoryOperation,
	HistorySlot,
	Incident,
	Incidents,
	OperationCount,
	SLOTS
} from '#activity/contract.ts'

// The home shows this many operations, a failed run counting as this many runs.
const BUSIEST = 30

// Failures further apart than this are two incidents.
const INCIDENT_GAP = Duration.minutes(15)
// How far back the incidents go, and how many of the newest are kept.
const INCIDENT_DAYS = Duration.days(10)

export const asTelemetryError = Effect.mapError(
	(cause: SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError | TelemetryError) =>
		Predicate.isTagged(cause, 'TelemetryError')
			? cause
			: TelemetryError.make({cause: Option.some(cause), message: UNAVAILABLE})
)

// An overview of every operation counted, as the watched Overview draws it.
function everyOperation(items: readonly CountedOperation[]) {
	return {items, last: Option.none<CountedOperation>()}
}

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
			name: Schema.OptionFromNullOr(CountedOperation.fields.name),
			until: Schema.OptionFromNullOr(Span.fields.start)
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
					${Option.match(Option.fromNullOr(query.until), {
						onNone: () => sql``,
						onSome: until => sql`AND traces.start < ${until}`
					})}
					AND (traces.rooted OR traces.start < ${query.settledBefore})
					${Option.match(Option.fromNullOr(query.name), {
						onNone: () => sql``,
						onSome: name => sql`AND traces.name = ${name}`
					})}
				)`
		}
		const RawOperationCount = Schema.Struct({
			...Struct.omit(CountedOperation.fields, ['state', 'usualMs']),
			interleavedPasses: Schema.Int,
			trailingFailures: Schema.Int,
			trailingPasses: Schema.Int
		})
		const listRawOperationCounts = SqlSchema.findAll({
			Request: OperationQuery,
			Result: RawOperationCount,
			execute: query => sql`
				WITH ${sample(query)}, ordered AS (
					SELECT *, row_number() OVER (PARTITION BY app, runtime, name ORDER BY start, arrival) AS seq
					FROM sample
				)
				SELECT app, runtime, name, count(*) AS count, sum(failed) AS failures,
					max(start) AS latest, ${percentiles},
					count(*) - coalesce(max(seq) FILTER (WHERE NOT failed), 0) AS trailingFailures,
					count(*) - coalesce(max(seq) FILTER (WHERE failed), 0) AS trailingPasses,
					coalesce(max(seq) FILTER (WHERE failed) - min(seq) FILTER (WHERE failed)
						+ 1 - sum(failed), 0) AS interleavedPasses
				FROM ordered AS sample GROUP BY app, runtime, name
				ORDER BY min(sample.start), min(sample.arrival)
			`
		})
		// The operations a query picks, encoded from the counted rows as SQL reads them.
		const PickedOperation = Schema.Struct(OperationKey.fields)
		// Seek by operation and time. Only earlier passing runs can establish usual duration.
		const listUsualBaselines = SqlSchema.findAll({
			Request: Schema.Struct({
				apps: OverviewRange.fields.apps,
				baselineStart: Span.fields.start,
				cutoff: Span.fields.start,
				picked: Schema.fromJsonString(Schema.Array(PickedOperation)),
				settledBefore: Span.fields.start
			}),
			Result: Schema.Struct({...OperationKey.fields, usualMs: HistorySlot.fields.durationMs}),
			execute: query => sql`
				WITH senders AS MATERIALIZED (
					SELECT root.id, ${effectiveRuntime(sql, sql`root.service`, sql`root.runtime`)} AS runtime, apps.value AS app
					FROM resources AS root JOIN json_each(${query.apps}) AS apps ON apps.key = root.service
				), picked AS (
					SELECT value ->> 'app' AS app, value ->> 'runtime' AS runtime, value ->> 'name' AS name
					FROM json_each(${query.picked})
				), baseline AS MATERIALIZED (
					SELECT picked.*, (
						SELECT json_group_array(duration ORDER BY duration) FROM (
							SELECT traces.duration
							FROM traces CROSS JOIN senders ON senders.id = traces.resource
							WHERE ${operationTrace} AND traces.broken IS NULL
							AND traces.name = picked.name AND senders.app = picked.app AND senders.runtime = picked.runtime
							AND traces.start >= ${query.baselineStart} AND traces.start < ${query.cutoff}
							AND (traces.rooted OR traces.start < ${query.settledBefore})
							ORDER BY traces.start DESC, traces.id DESC LIMIT 100
						)
					) AS durations FROM picked
				)
				SELECT app, runtime, name, json_extract(durations,
					'$[' || ((json_array_length(durations) * 75 + 99) / 100 - 1) || ']') AS usualMs
				FROM baseline WHERE json_array_length(durations) >= ${BASELINE_MIN_SAMPLES}
			`
		})
		const listOperationCounts = Effect.fnUntraced(function* (query: typeof OperationQuery.Type) {
			const raw = yield* listRawOperationCounts(query)
			if (Array.isReadonlyArrayEmpty(raw)) return []
			const baselines = pipe(
				yield* listUsualBaselines({
					apps: query.apps,
					baselineStart: DateTime.subtractDuration(query.cutoff, Duration.days(BASELINE_DAYS)),
					cutoff: query.cutoff,
					picked: raw,
					settledBefore: query.settledBefore
				}),
				Array.map(row => Tuple.make(OperationKey.of(row), row.usualMs)),
				HashMap.fromIterable
			)
			return Array.map(raw, row => {
				const usualMs = HashMap.get(baselines, OperationKey.of(row))
				return CountedOperation.make({
					...Struct.pick(row, ['app', 'count', 'failures', 'latest', 'name', 'p50Ms', 'p95Ms', 'runtime']),
					state: classifyOperationState({...row, usualMs}),
					usualMs
				})
			})
		})
		const listKeptTraces = SqlSchema.findAll({
			Request: Schema.Struct({...OperationQuery.fields, picked: Schema.fromJsonString(Schema.Array(PickedOperation))}),
			Result: Schema.Struct({
				...OperationKey.fields,
				...Struct.pick(OperationTrace.fields, ['id', 'duration', 'start']),
				...traceDetailFields,
				failureRank: Schema.Int,
				slowest: Schema.OptionFromNullOr(
					Schema.fromJsonString(Schema.Struct({durationMs: DurationFromFiniteMillis, name: Schema.String}))
				)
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
					kept.failureRank, traces.label, broken.name AS broken, broken.error, broken.exception,
					-- Where the run spent its time: the span whose length less its children's is longest, the root left out.
					(SELECT json_object('name', own.name, 'durationMs', own.ms) FROM (
						SELECT span.name, max(0, coalesce(span.duration, 0) - coalesce((
							SELECT sum(coalesce(child.duration, 0)) FROM spans AS child
							WHERE child.trace = span.trace AND child.parent = span.span
						), 0)) AS ms
						FROM spans AS span WHERE span.trace = traces.id AND span.span IS NOT traces.root
						ORDER BY ms DESC LIMIT 1
					) AS own) AS slowest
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

		// Every app Scope keeps, by its senders' service names, for the reads that cover them all.
		function keptApps(settledBefore: DateTime.Utc) {
			return Effect.map(listRetainedServices({services: Option.none(), settledBefore}), rows =>
				Record.fromIterableWith(RetainedService.ours(rows), row => [row.service, appName(row.service)])
			)
		}

		// A range's 60 slots as of now: each slot's length, the first slot's number counted from the epoch, and the moment before which runs have settled.
		const rangeSlots = Effect.fnUntraced(function* (range: TimeFrame) {
			const now = yield* DateTime.now
			const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
			return {
				first: Math.floor(DateTime.toEpochMillis(now) / slot) - Number.decrement(SLOTS),
				now,
				settledBefore: DateTime.subtractDuration(now, Duration.minutes(1)),
				slot
			}
		})
		// A range as of now: its slots and every operation it counts, settled, with each one's usual duration; the Overview and the History of a range both start from one such read.
		const countRange = Effect.fnUntraced(function* (
			range: TimeFrame,
			serviceFilter: Option.Option<readonly ServiceName[]> = Option.none(),
			name: Option.Option<string> = Option.none()
		) {
			const frame = yield* rangeSlots(range)
			const services = RetainedService.ours(
				yield* listRetainedServices({services: serviceFilter, settledBefore: frame.settledBefore})
			)
			const query = {
				apps: Record.fromIterableWith(services, row => [row.service, appName(row.service)]),
				cutoff: DateTime.subtractDuration(frame.now, TIME_FRAME_DURATIONS[range]),
				name,
				settledBefore: frame.settledBefore,
				until: Option.none<DateTime.Utc>()
			}
			return {counted: yield* listOperationCounts(query), frame, query, services}
		})

		// The operations picked from a range's counts, each with the runs it keeps as examples.
		const overviewFrom = Effect.fnUntraced(function* (
			counts: Effect.Success<ReturnType<typeof countRange>>,
			pick: (groups: readonly CountedOperation[]) => {
				items: readonly CountedOperation[]
				last: Option.Option<CountedOperation>
			} = everyOperation,
			latestFailure: typeof diagnosis = failureMessage
		) {
			const selection = pick(counts.counted)
			const kept = Array.map(
				yield* Array.isReadonlyArrayNonEmpty(selection.items)
					? listKeptTraces({...counts.query, picked: selection.items})
					: Effect.succeed([]),
				row => ({
					key: OperationKey.of(row),
					trace: OperationTrace.make({
						duration: row.duration,
						// Keep the full message for the newest failure returned by list_operations.
						failure: Option.all({
							error: Option.some(row.failureRank === 1 ? latestFailure(row) : diagnosis(row)),
							span: row.broken
						}),
						id: row.id,
						label: row.label,
						slowest: row.slowest,
						start: row.start
					})
				})
			)
			// Each operation's kept traces in the order SQL ranked them.
			const tracesByOperation = OperationKey.group(kept, Struct.get('key'), Struct.get('trace'))
			return {last: selection.last, overview: overviewOf(selection.items, tracesByOperation, counts.services)}
		})

		// Count every settled operation before gathering examples. MCP chooses the page before gathering its examples.
		const readOverview = Effect.fn('Telemetry.readOverview')(function* (
			range: TimeFrame,
			serviceFilter: Option.Option<readonly ServiceName[]> = Option.none(),
			name: Option.Option<string> = Option.none(),
			pick: Parameters<typeof overviewFrom>[1] = everyOperation
		) {
			return yield* overviewFrom(yield* countRange(range, serviceFilter, name), pick)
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
			const frame = yield* rangeSlots(range)
			// Sum every operation in the same read before limiting the chart to the busiest.
			const slots = Array.filter(
				yield* listOperationSlots({
					apps: yield* keptApps(frame.settledBefore),
					cutoff: DateTime.makeUnsafe(frame.first * frame.slot),
					name: Option.none<string>(),
					settledBefore: frame.settledBefore,
					slot: frame.slot,
					until: Option.none<DateTime.Utc>()
				}),
				row => row.at >= frame.first && row.at < frame.first + SLOTS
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
				first: frame.first,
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
				slot: frame.slot
			})
		})
		// Every operation's runs, failures and p95 duration in each slot of a range: what ran, settled as the overview counts it.
		const listHistoryOperationSlots = SqlSchema.findAll({
			Request: ActivityQuery,
			Result: Schema.Struct({...OperationKey.fields, ...HistorySlot.fields}),
			execute: query => sql`
				WITH ${sample(query)}
				SELECT app, runtime, name, CAST(start / ${query.slot} AS INTEGER) AS at, count(*) AS runs, sum(failed) AS failures,
					coalesce(json_extract(json_group_array(sample.duration ORDER BY sample.duration),
						'$[' || max(0, (count(*) * 95 + 99) / 100 - 1) || ']'), 0) AS durationMs
				FROM sample GROUP BY app, runtime, name, at ORDER BY at
			`
		})
		const operationOrder = pipe(
			Order.mapInput(Order.Number, (operation: HistoryOperation) => OPERATION_STATE_RANK[operation.state]),
			Order.combine(Order.mapInput(Order.flip(Order.Number), operation => operation.failures)),
			Order.combine(Order.mapInput(Order.flip(Order.Number), operation => operation.count)),
			Order.combine(Order.mapInput(Order.String, operation => operation.name))
		)
		// The range as it moves on, over the same window the overview counts, in 60 slots of which the oldest holds only its part inside the range: every app Scope keeps, with every active operation's slot history and reliable usual baseline; quiet apps stay selectable with empty operations and slots.
		const historyFrom = Effect.fnUntraced(function* (counts: Effect.Success<ReturnType<typeof countRange>>) {
			const slotRows = Array.filter(
				yield* listHistoryOperationSlots({...counts.query, slot: counts.frame.slot}),
				row => row.at >= counts.frame.first && row.at < counts.frame.first + SLOTS
			)
			const slotsByOp = OperationKey.group(slotRows, OperationKey.of, row =>
				HistorySlot.make({at: row.at, durationMs: row.durationMs, failures: row.failures, runs: row.runs})
			)
			const opsByApp = pipe(
				counts.counted,
				Array.map(row => ({
					app: row.app,
					operation: HistoryOperation.make({
						count: row.count,
						failures: row.failures,
						name: row.name,
						runtime: row.runtime,
						slots: pipe(slotsByOp, HashMap.get(OperationKey.of(row)), Option.getOrElse(Array.empty<HistorySlot>)),
						state: row.state,
						usualMs: row.usualMs
					})
				})),
				Array.groupBy(Struct.get('app')),
				Record.map(group => pipe(group, Array.map(Struct.get('operation')), Array.sort(operationOrder)))
			)
			const totalsByApp = pipe(
				slotRows,
				Array.groupBy(Struct.get('app')),
				Record.map(group => appTotals(group).slots)
			)
			const appNames = pipe(
				[...Record.values(counts.query.apps), ...Record.keys(opsByApp)],
				Array.dedupe,
				Array.sort(Order.String)
			)
			return History.make({
				apps: Array.map(appNames, name => {
					const operations = pipe(opsByApp, Record.get(name), Option.getOrElse(Array.empty<HistoryOperation>))
					return HistoryApp.make({
						name,
						operations,
						slots: pipe(totalsByApp, Record.get(name), Option.getOrElse(Array.empty<Count>)),
						state: rollupAppState(Array.map(operations, Struct.get('state')))
					})
				}),
				first: counts.frame.first,
				slot: counts.frame.slot
			})
		})
		// The last ten days' failed runs, grouped per operation into incidents wherever two failures are more than the gap apart.
		const listIncidents = SqlSchema.findAll({
			Request: Schema.Struct({
				apps: OverviewRange.fields.apps,
				cutoff: Span.fields.start,
				gap: Schema.Finite,
				limit: Schema.Int
			}),
			Result: Schema.Struct({
				app: AppName,
				broken: Schema.OptionFromNullOr(Span.fields.name),
				end: Span.fields.start,
				error: Span.fields.error,
				exception: Span.fields.exception,
				name: Schema.String,
				runtime: Runtime,
				start: Span.fields.start,
				trace: Incident.fields.trace
			}),
			execute: query => sql`
				WITH senders AS MATERIALIZED (
					SELECT root.id, ${effectiveRuntime(sql, sql`root.service`, sql`root.runtime`)} AS runtime, apps.value AS app
					FROM resources AS root JOIN json_each(${query.apps}) AS apps ON apps.key = root.service
				), failed AS (
					SELECT traces.id AS arrival, traces.start, traces.end, senders.app, senders.runtime, traces.name,
						coalesce(traces.start - lag(traces.end) OVER operation > ${query.gap}, 1) AS fresh
					FROM traces CROSS JOIN senders ON senders.id = traces.resource
					WHERE ${operationTrace} AND traces.start >= ${query.cutoff} AND traces.broken IS NOT NULL
					WINDOW operation AS (PARTITION BY senders.app, senders.runtime, traces.name ORDER BY traces.start, traces.id)
				), numbered AS (
					SELECT *, sum(fresh) OVER (
						PARTITION BY app, runtime, name ORDER BY start, arrival ROWS UNBOUNDED PRECEDING
					) AS incident FROM failed
				), ranked AS (
					SELECT *, min(start) OVER incident AS first, max(end) OVER incident AS last,
						row_number() OVER (PARTITION BY app, runtime, name, incident ORDER BY start DESC, arrival DESC) AS place
					FROM numbered WINDOW incident AS (PARTITION BY app, runtime, name, incident)
				)
				SELECT ranked.app, ranked.runtime, ranked.name, ranked.first AS start, ranked.last AS end,
					lower(hex(traces.traceId)) AS trace, broken.name AS broken, broken.error, broken.exception
				FROM ranked CROSS JOIN traces ON traces.id = ranked.arrival
				LEFT JOIN spans AS broken ON broken.trace = traces.id AND broken.span = traces.broken
				WHERE ranked.place = 1 AND traces.traceId IS NOT NULL
				ORDER BY ranked.last DESC, ranked.arrival DESC LIMIT ${query.limit}
			`
		})
		const readIncidents = Effect.gen(function* () {
			const now = yield* DateTime.now
			const rows = yield* listIncidents({
				apps: yield* keptApps(DateTime.subtractDuration(now, Duration.minutes(1))),
				cutoff: DateTime.subtractDuration(now, INCIDENT_DAYS),
				gap: Duration.toMillis(INCIDENT_GAP),
				// The newest two hundred, which the home lists a page at a time.
				limit: 200
			})
			return Incidents.make({
				incidents: Array.map(rows, row =>
					Incident.make({
						app: row.app,
						end: row.end,
						error: diagnosis(row),
						name: row.name,
						runtime: row.runtime,
						span: row.broken,
						start: row.start,
						trace: row.trace
					})
				)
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
		// When a range's reads may have changed: on a write, and at the moment the oldest trace leaves the frame or a trace settles, checked at least once a minute since a write can bring an earlier one.
		function rangeChanges(range: TimeFrame) {
			const deadlines = Effect.gen(function* () {
				const now = yield* DateTime.now
				const next = yield* listChanges({
					cutoff: DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range]),
					settledBefore: DateTime.subtractDuration(now, Duration.minutes(1))
				})
				const due = Array.getSomes([
					Option.map(next.oldest, DateTime.addDuration(TIME_FRAME_DURATIONS[range])),
					Option.map(next.unsettled, DateTime.addDuration(Duration.minutes(1)))
				])
				if (!Array.isReadonlyArrayNonEmpty(due)) {
					yield* Effect.sleep(Duration.minutes(1))
					return false
				}
				const at = Array.min(due, DateTime.Order)
				const wait = pipe(
					DateTime.distance(now, at),
					Duration.sum(Duration.millis(1)),
					Duration.min(Duration.minutes(1))
				)
				yield* Effect.sleep(wait)
				return DateTime.isLessThanOrEqualTo(at, DateTime.addDuration(now, wait))
			}).pipe(Stream.fromEffectRepeat, Stream.filter(Function.identity), Stream.as(undefined))
			return Stream.mergeAll([sql.reactive(['traces'], Effect.void), deadlines, slotWake(range)], {
				concurrency: 'unbounded'
			})
		}
		// Each range's counts, read once for its Overview and its History alike, as its changes come and its slots pass, no sooner than the range's pace; the latest replays to a late watcher.
		const counts = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				rangeChanges(range).pipe(
					liveRead(countRange(range), paceOf(range)),
					Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
				)
		})
		// What a range's watchers share: a read drawn from the range's counts, only when it changed.
		function fromCounts<A, E>(
			range: TimeFrame,
			span: string,
			read: (counted: Effect.Success<ReturnType<typeof countRange>>) => Effect.Effect<A, E>,
			same: Equivalence.Equivalence<A>
		) {
			return Stream.unwrap(RcMap.get(counts, range)).pipe(Stream.mapEffect(read), sharedTail({range, same, span}))
		}
		const overviews = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				fromCounts(
					range,
					'Telemetry.watch',
					counted => Effect.map(overviewFrom(counted, everyOperation, diagnosis), Struct.get('overview')),
					Schema.toEquivalence(Overview)
				)
		})
		const activities = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				rangeChanges(range).pipe(
					liveRead(readActivity(range), paceOf(range)),
					sharedTail({range, same: Schema.toEquivalence(ActivityOverview), span: 'Telemetry.watchActivity'})
				)
		})
		// A range's history moves on each slot and as its oldest run leaves it; incidents are read again on a write and each minute, as their ten days move on.
		const histories = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				fromCounts(range, 'Telemetry.watchHistory', historyFrom, Schema.toEquivalence(History))
		})
		const incidents = yield* RcMap.make({
			lookup: (_live: 'live') =>
				sql
					.reactive(['traces'], Effect.void)
					.pipe(
						Stream.merge(slotWake('1h')),
						liveRead(readIncidents),
						sharedTail({range: '10d', same: Schema.toEquivalence(Incidents), span: 'Telemetry.watchIncidents'})
					)
		})
		const diagnostics = yield* diagnosticReads(sql)
		return {
			...diagnostics,
			fragments: {...diagnostics.fragments, percentiles, traceFrom},
			readOverview,
			watch: (range: TimeFrame) => Stream.unwrap(RcMap.get(overviews, range)),
			watchActivity: (range: TimeFrame) => Stream.unwrap(RcMap.get(activities, range)),
			watchHistory: (range: TimeFrame) => Stream.unwrap(RcMap.get(histories, range)),
			watchIncidents: Stream.unwrap(RcMap.get(incidents, 'live'))
		}
	})
}) {
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'telemetry_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
