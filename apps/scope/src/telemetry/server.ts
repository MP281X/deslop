import {
	Array,
	Cache,
	Context,
	DateTime,
	Duration,
	Effect,
	Exit,
	Layer,
	Number,
	Option,
	Record,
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

import {OperationKey, RowIds, SLOTS, Span, traceDetailFields} from './contract.ts'
import type {Release} from './contract.ts'
import {diagnosticReads, toTelemetryError} from './diagnostics.ts'
import {migrations} from './migrations.ts'
import {foundOperations, usualOf} from './range.ts'
import type {RangeFrame} from './range.ts'
import {RunColumns, countedRuns, talliesOf, usesOf} from './runs.ts'
import type {CountedRuns} from './runs.ts'
import {appOf} from './senders.ts'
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
		// A subscription: a trace whose first span never came waits too, without a root.
		const streamTrace = sql`traces.waits AND traces.root IS NOT NULL`
		const app = appOf(sql, sql`root.service`)
		// The index on start hands the runs over oldest first, the earlier arrival first within a millisecond.
		const listSlotRuns = SqlSchema.findAll({
			Request: Schema.Struct({
				from: Span.fields.start,
				// Those of one release; none for every sender of ours.
				senders: Schema.OptionFromNullOr(RowIds),
				// Subscriptions held open instead of runs.
				streams: Schema.Boolean,
				until: Schema.OptionFromNullOr(Span.fields.start)
			}),
			Result: RunColumns,
			execute: query => sql`
				SELECT ${app} AS app, root.runtime, run.name, json_group_array(run.id) AS id,
					json_group_array(run.start) AS start, json_group_array(run.duration) AS duration,
					json_group_array(run.broken IS NOT NULL) AS failed, json_group_array(run.rooted) AS rooted
				FROM (
					SELECT traces.* FROM traces ${Option.isSome(Option.fromNullOr(query.senders)) ? sql`INDEXED BY traces_by_resource` : sql``}
					WHERE ${query.streams ? streamTrace : operationTrace} AND traces.start >= ${query.from}
					${Option.match(Option.fromNullOr(query.until), {
						onNone: () => sql``,
						onSome: until => sql`AND traces.start < ${until}`
					})}
					${Option.match(Option.fromNullOr(query.senders), {
						onNone: () => sql``,
						onSome: senders => sql`AND traces.resource IN (SELECT value FROM json_each(${senders}))`
					})}
					ORDER BY traces.start, traces.id
				-- Looked up from the run: every release leaves a sender behind, and reading them all outweighs a slot's runs.
				) AS run CROSS JOIN resources AS root ON root.id = run.resource
				-- One of an app that is gone is told no more.
				GROUP BY 1, 2, 3 HAVING app IN ${sql.in(APP_NAMES)}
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
		// Seek by operation and time. Only earlier passing runs can establish usual duration.
		const listUsualBaselines = SqlSchema.findAll({
			Request: Schema.Struct({
				cutoff: Span.fields.start,
				picked: Schema.fromJsonString(Schema.Array(OperationKey)),
				settledBefore: Span.fields.start
			}),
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
		// What each operation usually took before the range, by its id.
		const readUsual = Effect.fnUntraced(function* (
			picked: readonly OperationKey[],
			range: {readonly cutoff: DateTime.Utc; readonly settledBefore: DateTime.Utc}
		) {
			// A few at a time: a query holds the server up until it ends.
			return yield* pipe(
				picked,
				Array.chunksOf(32),
				Effect.forEach(some => Effect.andThen(Effect.yieldNow, listUsualBaselines({...range, picked: some})), {
					concurrency: 1
				}),
				Effect.map(Array.flatten),
				Effect.map(Record.fromIterableWith(row => [OperationKey.id(row), row.usualMs]))
			)
		})
		// A range as every release lived it, or these senders alone.
		const readRange = Effect.fnUntraced(function* (
			range: Range,
			asked: {readonly senders: Option.Option<readonly number[]>; readonly streams: boolean}
		) {
			// A release's runs are few and found by its senders, so two short reads hold nobody up.
			const count = Option.isSome(asked.senders) ? 1 : SLOTS
			const slot = Duration.toMillis(RANGE_DURATIONS[range]) / count
			const now = yield* DateTime.now
			const cutoff = DateTime.subtractDuration(now, RANGE_DURATIONS[range])
			const settledBefore = DateTime.subtractDuration(now, Duration.minutes(1))
			const settled = {cutoff: DateTime.toEpochMillis(cutoff), settledBefore: DateTime.toEpochMillis(settledBefore)}
			const last = Math.floor(DateTime.toEpochMillis(now) / slot)
			const first = last - Number.decrement(count)
			// The range starts inside the slot before the first drawn, whose earlier runs are counted out. A query holds the server up until it ends, so others get their turn before each.
			const slots = yield* Effect.forEach(
				Array.range(Number.decrement(first), last),
				at =>
					Effect.andThen(
						Effect.yieldNow,
						listSlotRuns({
							...asked,
							from: DateTime.makeUnsafe(at * slot),
							// A run a fast clock dated ahead belongs to the last slot.
							until: at < last ? Option.some(DateTime.makeUnsafe(Number.increment(at) * slot)) : Option.none()
						})
					),
				{concurrency: 1}
			)
			const tallies = talliesOf(slots, settled)
			// How long a subscription is held open has no usual.
			const usual = yield* readUsual(asked.streams ? [] : Array.map(tallies, Struct.get('key')), {
				cutoff,
				settledBefore
			})
			const hour = {...settled, cutoff: DateTime.toEpochMillis(DateTime.subtractDuration(now, Duration.hours(1)))}
			return {
				counted: Array.map(tallies, found => countedRuns(found.key, found.tally, usualOf(usual, found.key))),
				first,
				hour: usesOf(Array.drop(slots, Number.increment(Math.floor(hour.cutoff / slot) - first)), hour),
				slot,
				uses: pipe(
					slots,
					Array.drop(1),
					Array.flatMap((runs, index) => Array.map(usesOf([runs], settled), Struct.assign({at: first + index})))
				),
				usual
			} satisfies RangeFrame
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
			const page = pick(
				(yield* Option.isNone(senders) && !asked.streams
					? Cache.get(ranges, asked.since)
					: readRange(asked.since, {senders, streams: asked.streams})).counted
			)
			const runs = Array.flatMap(page.items, counted => [counted.slowest, ...Option.toArray(counted.newestFailure)])
			return {
				nextOffset: page.nextOffset,
				operations: foundOperations(page.items, yield* listFailures(Array.map(runs, Struct.get('id'))))
			}
		})
		return {
			...diagnosticReads(sql),
			// The last day, which every app's health is read from.
			day: Cache.get(ranges, '24h'),
			readOperations
		}
	})
}) {
	static readonly migrations = layerMigrations('telemetry_migrations', migrations)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
