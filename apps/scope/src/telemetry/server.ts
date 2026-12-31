import {
	Array,
	Cache,
	Context,
	DateTime,
	Duration,
	Effect,
	Exit,
	HashSet,
	Layer,
	Number,
	Option,
	PubSub,
	Record,
	Ref,
	Schema,
	Struct,
	pipe
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {APP_NAMES} from '@deslop/components/apps'
import {RANGE_DURATIONS} from '@deslop/components/range'
import type {Range} from '@deslop/components/range'
import {layerMigrations} from '@deslop/runtime/server/migrations'
import {DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

import {OperationKey, RowIds, Span, traceDetailFields} from './contract.ts'
import type {Release} from './contract.ts'
import {diagnosticReads, toTelemetryError} from './diagnostics.ts'
import {incidentReads} from './incidents.ts'
import {migrations} from './migrations.ts'
import {quarterReads} from './quarters.ts'
import {foundOperations} from './range.ts'
import {RunColumns, countedRuns, talliesOf} from './runs.ts'
import type {CountedRuns} from './runs.ts'
import {appOf, buildOf} from './senders.ts'
import {BASELINE_DAYS, BASELINE_MIN_SAMPLES} from './shared.ts'

export const asTelemetryError = Effect.mapError(toTelemetryError)

// The tables and the reads the screen and the tools build on.
export class Telemetry extends Context.Service<Telemetry>()('@deslop/scope/telemetry/server/Telemetry', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// In KiB. What the screen and the alerts read over and over stays in memory: when other work on the machine pushes the file out of the system's own cache, each read would fetch it from the disk again and hold the server up for seconds.
		yield* sql`PRAGMA cache_size = -65536`

		// Keep unrouted HTTP traces searchable, but scanners are not application operations.
		const operationTrace = sql`NOT traces.waits AND traces.name NOT LIKE '% (no route)'`
		// A root can arrive in a later export. Give it a minute before counting its work anywhere.
		function settledAt(before: number) {
			return sql`(traces.rooted OR traces.start < ${before})`
		}
		// A subscription: a trace whose first span never came waits too, without a root.
		const streamTrace = sql`traces.waits AND traces.root IS NOT NULL`
		const app = appOf(sql, sql`root.service`)
		// The index on start hands the runs over oldest first, the earlier arrival first within a millisecond.
		const listRuns = SqlSchema.findAll({
			Request: Schema.Struct({
				from: Span.fields.start,
				// Those of one release; none for every sender of ours.
				senders: Schema.OptionFromNullOr(RowIds),
				settledBefore: Span.fields.start,
				// Subscriptions held open instead of runs.
				streams: Schema.Boolean,
				until: Schema.OptionFromNullOr(Span.fields.start)
			}),
			Result: RunColumns,
			execute: query => sql`
				SELECT ${app} AS app, root.runtime, run.name,
					json_group_array(run.id) AS id,
					json_group_array(run.start) AS start, json_group_array(run.duration) AS duration,
					json_group_array(run.broken IS NOT NULL) AS failed
				FROM (
					SELECT traces.* FROM traces ${Option.isSome(Option.fromNullOr(query.senders)) ? sql`INDEXED BY traces_by_resource` : sql``}
					WHERE ${query.streams ? streamTrace : operationTrace} AND traces.start >= ${query.from} AND ${settledAt(query.settledBefore)}
					${Option.match(Option.fromNullOr(query.until), {
						onNone: () => sql``,
						onSome: until => sql`AND traces.start < ${until}`
					})}
					${Option.match(Option.fromNullOr(query.senders), {
						onNone: () => sql``,
						onSome: senders => sql`AND traces.resource IN (SELECT value FROM json_each(${senders}))`
					})}
					ORDER BY traces.start, traces.id
				-- Looked up from the run: every release leaves a sender behind, and reading them all outweighs an hour's runs.
				) AS run CROSS JOIN resources AS root ON root.id = run.resource
				-- One of an app that is gone is told no more.
				GROUP BY 1, 2, 3 HAVING app IN ${sql.in(APP_NAMES)}
			`
		})
		const listReleaseSenders = SqlSchema.findAll({
			Request: Schema.Int,
			Result: Schema.Struct({id: Schema.Int}),
			execute: place => sql`
				WITH placed AS (
					SELECT id, dense_rank() OVER (PARTITION BY service, runtime ORDER BY ${buildOf(sql, sql`version`)} DESC) AS place
					FROM resources WHERE version IS NOT NULL
				)
				SELECT id FROM placed WHERE place = ${place}
			`
		})
		// Seek by operation and time. Only earlier passing runs can establish usual duration.
		const listUsualBaselines = SqlSchema.findAll({
			Request: Schema.Struct({cutoff: Span.fields.start, picked: Schema.fromJsonString(Schema.Array(OperationKey))}),
			Result: Schema.Struct({...OperationKey.fields, usualMs: DurationFromFiniteMillis}),
			execute: query => sql`
				WITH picked AS (
					SELECT value ->> 'app' AS app, value ->> 'runtime' AS runtime, value ->> 'name' AS name
					FROM json_each(${query.picked})
				), baseline AS MATERIALIZED (
					SELECT picked.*, (
						SELECT json_group_array(duration ORDER BY duration) FROM (
							SELECT traces.duration
							FROM traces CROSS JOIN resources AS root ON root.id = traces.resource
							WHERE ${operationTrace} AND traces.broken IS NULL
							AND traces.name = picked.name AND ${app} = picked.app AND root.runtime = picked.runtime
							AND traces.start >= ${query.cutoff - Duration.toMillis(Duration.days(BASELINE_DAYS))} AND traces.start < ${query.cutoff}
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
		// What the operations asked about usually took before each range. That hardly moves within a day and costs far more to read than the range itself, so it is read again every ten minutes, and at once for an operation new since.
		const known = yield* Cache.make({
			capacity: 6,
			lookup: (_: Range) =>
				Ref.make({asked: HashSet.empty<string>(), usual: Record.empty<string, Duration.Duration>()}),
			timeToLive: '10 minutes'
		})
		const readUsual = Effect.fnUntraced(function* (
			range: Range,
			counted: readonly CountedRuns[],
			frame: {readonly cutoff: DateTime.Utc}
		) {
			const held = yield* Cache.get(known, range)
			const before = yield* Ref.get(held)
			const missing = pipe(
				counted,
				Array.map(Struct.get('key')),
				Array.filter(key => !HashSet.has(before.asked, OperationKey.id(key)))
			)
			if (Array.isReadonlyArrayEmpty(missing)) return before.usual
			// A few at a time: a query holds the server up until it ends.
			const additions = yield* pipe(
				missing,
				Array.chunksOf(32),
				Effect.forEach(picked => Effect.andThen(Effect.yieldNow, listUsualBaselines({cutoff: frame.cutoff, picked})), {
					concurrency: 1
				}),
				Effect.map(Array.flatten),
				Effect.map(Record.fromIterableWith(row => [OperationKey.id(row), row.usualMs]))
			)
			const asked = HashSet.fromIterable(Array.map(missing, OperationKey.id))
			return (yield* Ref.updateAndGet(held, current => ({
				asked: HashSet.union(current.asked, asked),
				usual: {...current.usual, ...additions}
			}))).usual
		})
		// A range as every release lived it, or these senders alone.
		const readRange = Effect.fnUntraced(function* (
			range: Range,
			asked: {readonly senders: Option.Option<readonly number[]>; readonly streams: boolean}
		) {
			const now = yield* DateTime.now
			const cutoff = DateTime.subtractDuration(now, RANGE_DURATIONS[range])
			// A query holds the server up until it ends, so none reads more than a day and others get their turn before each. A release's runs are few and found by its senders, so all of them hold nobody up.
			const days = Option.isSome(asked.senders) ? 1 : Math.ceil(Duration.toDays(RANGE_DURATIONS[range]))
			const runs = yield* pipe(
				Array.makeBy(days, day => DateTime.add(cutoff, {days: day})),
				Effect.forEach(
					(from, day) =>
						Effect.andThen(
							Effect.yieldNow,
							listRuns({
								...asked,
								from,
								settledBefore: DateTime.subtract(now, {minutes: 1}),
								until: Number.increment(day) < days ? Option.some(DateTime.add(from, {days: 1})) : Option.none()
							})
						),
					{concurrency: 1}
				),
				Effect.map(Array.flatten)
			)
			return {counted: Array.map(talliesOf(runs), found => countedRuns(found.key, found.tally)), cutoff}
		})
		// A range read a moment ago answers whoever asks next: a second for an hour, twenty for the longer ones. One that could not be read is read again.
		const ranges = yield* Cache.makeWith((range: Range) => readRange(range, {senders: Option.none(), streams: false}), {
			capacity: 6,
			timeToLive: (exit, range) =>
				Exit.isSuccess(exit)
					? pipe(RANGE_DURATIONS[range], Duration.divideUnsafe(3600), Duration.min(Duration.seconds(20)))
					: 0
		})
		// The operations a tool picks from a range's counts, each with its slowest run and its newest failure in full.
		const readOperations = Effect.fn('Telemetry.readOperations')(function* (
			asked: {readonly release: Option.Option<Release>; readonly since: Range; readonly streams: boolean},
			pick: (counted: readonly CountedRuns[]) => {items: readonly CountedRuns[]; nextOffset: Option.Option<number>}
		) {
			const senders = yield* Option.match(asked.release, {
				onNone: () => Effect.succeedNone,
				onSome: release =>
					Effect.map(listReleaseSenders(release === 'current' ? 1 : 2), found =>
						Option.some(Array.map(found, Struct.get('id')))
					)
			})
			const range = yield* Option.isNone(senders) && !asked.streams
				? Cache.get(ranges, asked.since)
				: readRange(asked.since, {senders, streams: asked.streams})
			const page = pick(range.counted)
			// How long a subscription is held open has no usual.
			const usual = yield* asked.streams ? Effect.succeed({}) : readUsual(asked.since, page.items, range)
			const runs = Array.flatMap(page.items, counted => [counted.slowest, ...Option.toArray(counted.newestFailure)])
			return {
				nextOffset: page.nextOffset,
				operations: foundOperations(page.items, usual, yield* listFailures(Array.map(runs, Struct.get('id'))))
			}
		})
		const quarters = yield* quarterReads(sql, {app, operationTrace, settledAt})
		const incidents = incidentReads(sql)
		// Every export asks which steps are watched, and only a failure adds one; a minute is soon enough to let one go.
		const [watched, forgetWatched] = yield* Effect.cachedInvalidateWithTTL(incidents.watched, exit =>
			Exit.isSuccess(exit) ? '1 minute' : 0
		)
		const news = yield* PubSub.sliding<void>(1)
		const tell = PubSub.publish(news, undefined)
		return {
			...diagnosticReads(sql),
			// The last day and week, which every app's health is read from.
			day: quarters.day,
			// Something failed, which starts to be watched.
			failing: Effect.andThen(forgetWatched, tell),
			...Struct.pick(incidents, ['forget', 'incidents', 'judge']),
			// What the last exports brought, for whoever shows how the apps stand; the ones who save exports say so.
			news,
			// Something watched passed, or a release was heard from for the first time.
			passing: tell,
			readOperations,
			watched,
			week: quarters.week
		}
	})
}) {
	static readonly migrations = layerMigrations('telemetry_migrations', migrations)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
