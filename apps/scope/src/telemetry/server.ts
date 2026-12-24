import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Layer,
	MutableRef,
	Number,
	Option,
	RcMap,
	Record,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import type {SqlError, Statement} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {ActivityOverview, AppName} from '@deslop/runtime/shared/activity'
import {liveRead} from '@deslop/runtime/shared/live-read'
import type {TimeFrame} from '@deslop/runtime/shared/time'
import {DurationFromFiniteMillis, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {
	OperationKey,
	RetainedOperations,
	RetainedService,
	SLOTS,
	ServiceName,
	Span,
	Trace,
	appName,
	ourService,
	traceDetailFields
} from './contract.ts'
import type {CountedOperation, Release} from './contract.ts'
import {diagnosticReads, toTelemetryError} from './diagnostics.ts'
import {paceOf, rangeChanges, sharedTail} from './live.ts'
import {migrations} from './migrations.ts'
import {finite} from './numbers.ts'
import {activityOf, foundOperations, usualOf} from './range.ts'
import type {RangeFrame, Usual} from './range.ts'
import {RunColumns, countedRuns, runSlot, talliesOf} from './runs.ts'
import {effectiveRuntime} from './senders.ts'
import {BASELINE_DAYS, BASELINE_MIN_SAMPLES} from './shared.ts'
import {slotJournal} from './slots.ts'
import type {SlotBounds} from './slots.ts'

export const asTelemetryError = Effect.mapError(toTelemetryError)

// How long what an operation usually takes stands, at most: runs that leave a range become part of it.
const USUAL_KEPT = Duration.minutes(5)

// The tables and the live reads the screen and the tools build on.
export class Telemetry extends Context.Service<Telemetry>()('@deslop/scope/telemetry/server/Telemetry', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient

		// The trace beside its root's sender, and the span where it broke.
		const traceFrom = sql`FROM traces JOIN resources AS root ON root.id = traces.resource`
		// Keep unrouted HTTP traces searchable, but scanners are not application operations.
		const operationTrace = sql`NOT traces.waits AND traces.name NOT LIKE '% (no route)'
			AND ${finite(sql, sql`traces.start`)} AND ${finite(sql, sql`traces.duration`)}`
		// Nearest-rank latency of a measured span, zero without samples.
		const percentiles = sql`
			coalesce(json_extract(json_group_array(sample.duration ORDER BY sample.duration),
				'$[' || max(0, (count(*) + 1) / 2 - 1) || ']'), 0) AS p50Ms,
			coalesce(json_extract(json_group_array(sample.duration ORDER BY sample.duration),
				'$[' || max(0, (count(*) * 95 + 99) / 100 - 1) || ']'), 0) AS p95Ms
		`
		const Senders = Schema.fromJsonString(Schema.Record(ServiceName, AppName))
		const senderRuntime = effectiveRuntime(sql, sql`root.service`, sql`root.runtime`)
		function appsOf(services: typeof Senders.Encoded) {
			return sql`apps AS MATERIALIZED (SELECT key AS service, value AS app FROM json_each(${services}))`
		}
		// Looked up from the trace: every release leaves a sender behind, and reading them all outweighs a slot's runs.
		function senderOf(resource: Statement.Fragment) {
			return sql`
				CROSS JOIN resources AS root ON root.id = ${resource}
				CROSS JOIN apps ON apps.service = root.service
			`
		}
		// The app of every sender of ours, by its service name.
		const sendersOfOurs = Effect.map(
			SqlSchema.findAll({
				Request: Schema.Void,
				Result: Schema.Struct({service: ServiceName}),
				execute: () => sql`SELECT DISTINCT service FROM resources`
			})(),
			rows =>
				pipe(
					rows,
					Array.map(Struct.get('service')),
					Array.filter(ourService),
					Record.fromIterableWith(service => [service, appName(service)])
				)
		)
		const RowIds = Schema.fromJsonString(Schema.Array(Schema.Int))
		// The index on start hands the runs over oldest first, the earlier arrival first within a millisecond.
		const listSlotRuns = SqlSchema.findAll({
			Request: Schema.Struct({
				apps: Senders,
				from: Span.fields.start,
				// Those of one release; none for every sender of ours.
				senders: Schema.OptionFromNullOr(RowIds),
				until: Schema.OptionFromNullOr(Span.fields.start)
			}),
			Result: RunColumns,
			execute: query => sql`
				WITH ${appsOf(query.apps)}
				SELECT apps.app, ${senderRuntime} AS runtime, run.name, json_group_array(run.id) AS id,
					json_group_array(run.start) AS start, json_group_array(run.duration) AS duration,
					json_group_array(run.broken IS NOT NULL) AS failed, json_group_array(run.rooted) AS rooted
				FROM (
					SELECT traces.* FROM traces WHERE ${operationTrace} AND traces.start >= ${query.from}
					${Option.match(Option.fromNullOr(query.until), {
						onNone: () => sql``,
						onSome: until => sql`AND traces.start < ${until}`
					})}
					${Option.match(Option.fromNullOr(query.senders), {
						onNone: () => sql``,
						onSome: senders => sql`AND traces.resource IN (SELECT value FROM json_each(${senders}))`
					})}
					ORDER BY traces.start, traces.id
				) AS run ${senderOf(sql`run.resource`)}
				GROUP BY 1, 2, 3
			`
		})
		// The senders of each app's release, the newest being the one first heard from last.
		const listReleaseSenders = SqlSchema.findAll({
			Request: Schema.Int,
			Result: Schema.Struct({id: Schema.Int}),
			execute: place => sql`
				WITH sender AS (
					SELECT id, service, runtime, min(id) OVER (PARTITION BY service, runtime, version) AS arrival
					FROM resources WHERE version IS NOT NULL
				), placed AS (
					SELECT id, dense_rank() OVER (PARTITION BY service, runtime ORDER BY arrival DESC) AS place FROM sender
				)
				SELECT id FROM placed WHERE place = ${place}
			`
		})
		// The operations a query picks, encoded as SQL reads them.
		const PickedOperation = Schema.Struct(OperationKey.fields)
		// Seek by operation and time. Only earlier passing runs can establish usual duration.
		const listUsualBaselines = SqlSchema.findAll({
			Request: Schema.Struct({
				apps: Senders,
				baselineStart: Span.fields.start,
				cutoff: Span.fields.start,
				picked: Schema.fromJsonString(Schema.Array(PickedOperation)),
				settledBefore: Span.fields.start
			}),
			Result: Schema.Struct({...OperationKey.fields, usualMs: DurationFromFiniteMillis}),
			execute: query => sql`
				WITH ${appsOf(query.apps)}, picked AS (
					SELECT value ->> 'app' AS app, value ->> 'runtime' AS runtime, value ->> 'name' AS name
					FROM json_each(${query.picked})
				), baseline AS MATERIALIZED (
					SELECT picked.*, (
						SELECT json_group_array(duration ORDER BY duration) FROM (
							SELECT traces.duration
							FROM traces ${senderOf(sql`traces.resource`)}
							WHERE ${operationTrace} AND traces.broken IS NULL
							AND traces.name = picked.name AND apps.app = picked.app AND ${senderRuntime} = picked.runtime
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
		// What a row says of a run beyond its numbers: its id, and where it broke and why.
		const listFailures = SqlSchema.findAll({
			Request: RowIds,
			Result: Schema.Struct({arrival: Schema.Int, ...traceDetailFields}),
			execute: arrivals => sql`
				SELECT traces.id AS arrival, lower(hex(traces.traceId)) AS id, broken.name AS broken, broken.error, broken.exception
				FROM json_each(${arrivals}) AS picked CROSS JOIN traces ON traces.id = picked.value
				LEFT JOIN spans AS broken ON broken.trace = traces.id AND broken.span = traces.broken
			`
		})
		const listRetainedServices = SqlSchema.findAll({
			Request: Trace.fields.start,
			Result: RetainedService,
			execute: settledBefore => sql`
				WITH pending AS (
					SELECT resource, count(*) AS runs, sum(broken IS NOT NULL) AS failures
					FROM traces INDEXED BY traces_by_start WHERE ${operationTrace} AND NOT rooted AND start >= ${settledBefore}
					GROUP BY resource
				)
				SELECT root.service, sum(kept.runs - coalesce(pending.runs, 0)) AS count,
					sum(kept.failures - coalesce(pending.failures, 0)) AS failures
				FROM ${sql(RetainedOperations.table)} AS kept JOIN resources AS root ON root.id = kept.resource
				LEFT JOIN pending USING (resource)
				WHERE kept.runs > coalesce(pending.runs, 0)
				GROUP BY root.service
			`
		})
		const loadSlot = Effect.fnUntraced(function* (bounds: SlotBounds) {
			const runs = yield* listSlotRuns({
				...Struct.pick(bounds, ['from', 'until']),
				apps: yield* sendersOfOurs,
				senders: Option.none()
			})
			return runSlot(bounds.at, bounds.until, runs)
		})
		// What each operation usually took before the range, by its id: asked once, and again as the range moves on.
		const readUsual = Effect.fnUntraced(function* (
			known: Usual,
			keys: readonly OperationKey[],
			range: {readonly cutoff: DateTime.Utc; readonly settledBefore: DateTime.Utc}
		) {
			const picked = Array.filter(keys, key => !Record.has(known, OperationKey.id(key)))
			if (Array.isReadonlyArrayEmpty(picked)) return known
			const apps = yield* sendersOfOurs
			const baselineStart = DateTime.subtractDuration(range.cutoff, Duration.days(BASELINE_DAYS))
			// A few at a time: a query holds the server up until it ends.
			const baselines = yield* pipe(
				picked,
				Array.chunksOf(32),
				Effect.forEach(
					some => Effect.andThen(Effect.yieldNow, listUsualBaselines({...range, apps, baselineStart, picked: some})),
					{concurrency: 1}
				)
			)
			return {
				...known,
				...Record.fromIterableWith(picked, key => [OperationKey.id(key), Option.none()]),
				...Record.fromIterableWith(Array.flatten(baselines), row => [OperationKey.id(row), Option.some(row.usualMs)])
			} satisfies Usual
		})
		const readRange = Effect.fnUntraced(function* (held: {
			readonly length: Duration.Duration
			readonly readSlots: (
				first: number,
				last: number
			) => Effect.Effect<readonly ReturnType<typeof runSlot>[], SqlError.SqlError | Schema.SchemaError>
			readonly usual: MutableRef.MutableRef<{readonly at: number; readonly known: Usual}>
		}) {
			const slot = Duration.toMillis(held.length) / SLOTS
			const now = yield* DateTime.now
			const cutoff = DateTime.subtractDuration(now, held.length)
			const settledBefore = DateTime.subtractDuration(now, Duration.minutes(1))
			const settled = {cutoff: DateTime.toEpochMillis(cutoff), settledBefore: DateTime.toEpochMillis(settledBefore)}
			const last = Math.floor(DateTime.toEpochMillis(now) / slot)
			const first = last - Number.decrement(SLOTS)
			// The range starts inside this slot, whose earlier runs are counted out.
			const oldest = Math.floor(settled.cutoff / slot)
			const slots = yield* held.readSlots(oldest, last)
			const tallies = talliesOf(Array.map(slots, Struct.get('runs')), settled)
			const before = MutableRef.get(held.usual)
			const asked = Math.floor(DateTime.toEpochMillis(now) / Number.min(slot, Duration.toMillis(USUAL_KEPT)))
			const usual = yield* readUsual(before.at === asked ? before.known : {}, Array.map(tallies, Struct.get('key')), {
				cutoff,
				settledBefore
			})
			MutableRef.set(held.usual, {at: asked, known: usual})
			return {
				counted: Array.map(tallies, found => countedRuns(found.key, found.tally, usualOf(usual, found.key))),
				first,
				last,
				settled,
				slot,
				// The sixty slots drawn leave the one the range starts in out.
				uses: Array.flatMap(slots, found => (found.at < first ? [] : found.uses(settled))),
				usual
			} satisfies RangeFrame
		})
		const openSlots = yield* slotJournal(sql, 'traces')
		// A range just left stays read for a while: going back to it, or a tool asking next, starts from what it held.
		const ranges = yield* RcMap.make({
			idleTimeToLive: '1 minute',
			lookup: (range: TimeFrame) => {
				const length = TIME_FRAME_DURATIONS[range]
				return Effect.map(openSlots(Duration.toMillis(length) / SLOTS, loadSlot), readSlots =>
					readRange({length, readSlots, usual: MutableRef.make({at: -1, known: {}})})
				)
			}
		})

		// A range as one release alone lived it, read when asked for.
		const readRelease = Effect.fnUntraced(function* (range: TimeFrame, release: Release) {
			const length = TIME_FRAME_DURATIONS[range]
			const senders = yield* listReleaseSenders(release === 'current' ? 1 : 2)
			return yield* readRange({
				length,
				readSlots: Effect.fnUntraced(function* (first) {
					const from = DateTime.makeUnsafe((first * Duration.toMillis(length)) / SLOTS)
					const runs = yield* listSlotRuns({
						apps: yield* sendersOfOurs,
						from,
						senders: Option.some(Array.map(senders, Struct.get('id'))),
						until: Option.none()
					})
					return [runSlot(first, Option.none(), runs)]
				}),
				usual: MutableRef.make({at: -1, known: {}})
			})
		})
		// The operations a tool picks from a range's counts, each with its slowest run and its newest failure in full.
		const readOperations = Effect.fn('Telemetry.readOperations')(function* (
			asked: {readonly release: Option.Option<Release>; readonly since: TimeFrame},
			pick: (groups: readonly CountedOperation[]) => {
				items: readonly CountedOperation[]
				last: Option.Option<CountedOperation>
			}
		) {
			const frame = yield* Option.match(asked.release, {
				onNone: () => Effect.flatten(RcMap.get(ranges, asked.since)),
				onSome: release => readRelease(asked.since, release)
			})
			const page = pick(Array.map(frame.counted, Struct.get('operation')))
			const picked = HashSet.fromIterable(page.items)
			const shown = Array.filter(frame.counted, counted => HashSet.has(picked, counted.operation))
			const runs = Array.flatMap(shown, counted => [counted.slowest, ...Option.toArray(counted.newestFailure)])
			return {
				apps: foundOperations(
					shown,
					yield* listFailures(Array.map(runs, Struct.get('id'))),
					yield* listRetainedServices(DateTime.makeUnsafe(frame.settled.settledBefore))
				),
				last: page.last
			}
		}, Effect.scoped)
		// Each range read once for all that is drawn from it, as its changes come and its slots pass, no sooner than its pace; the latest replays to a late watcher.
		const frames = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				Effect.flatMap(RcMap.get(ranges, range), read =>
					rangeChanges(sql, range).pipe(
						liveRead(read, paceOf(range)),
						Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
					)
				)
		})
		const activities = yield* RcMap.make({
			lookup: (range: TimeFrame) =>
				Effect.flatMap(RcMap.get(frames, range), stream =>
					stream.pipe(
						Stream.map(activityOf),
						sharedTail({range, same: Schema.toEquivalence(ActivityOverview), span: 'Telemetry.watchActivity'})
					)
				)
		})
		const diagnostics = diagnosticReads(sql)
		return {
			...diagnostics,
			// The last day as it moves on, which every app's health is read from.
			day: Stream.unwrap(RcMap.get(frames, '24h')),
			fragments: {...diagnostics.fragments, percentiles, traceFrom},
			readOperations,
			watchActivity: (range: TimeFrame) => Stream.unwrap(RcMap.get(activities, range))
		}
	})
}) {
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'telemetry_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
