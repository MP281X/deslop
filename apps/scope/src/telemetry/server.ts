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
import {HOUR_QUARTERS, QUARTER_MS, weekFrom} from '@deslop/components/squares'
import {layerMigrations} from '@deslop/runtime/server/migrations'
import {DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

import {HeardQuarter, OperationKey, RowIds, SLOTS, Span, traceDetailFields} from './contract.ts'
import type {Release} from './contract.ts'
import {diagnosticReads, toTelemetryError} from './diagnostics.ts'
import {migrations} from './migrations.ts'
import {foundOperations} from './range.ts'
import type {RangeFrame} from './range.ts'
import {QuarterRuns, RunColumns, countedRuns, talliesOf, usesOf} from './runs.ts'
import type {CountedRuns, Week} from './runs.ts'
import {appOf} from './senders.ts'
import {BASELINE_DAYS, BASELINE_MIN_SAMPLES} from './shared.ts'

export const asTelemetryError = Effect.mapError(toTelemetryError)

// How long the settled part of a range is kept; one that could not be read is read again.
function keptAWhile(exit: Exit.Exit<unknown, unknown>) {
	return Exit.isSuccess(exit) ? '10 minutes' : 0
}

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
				// The newest slot, which a run a fast clock dated ahead belongs to, and how long one is.
				last: Schema.Int,
				// Those of one release; none for every sender of ours.
				senders: Schema.OptionFromNullOr(RowIds),
				slot: Schema.Finite,
				// Subscriptions held open instead of runs.
				streams: Schema.Boolean,
				until: Schema.OptionFromNullOr(Span.fields.start)
			}),
			Result: RunColumns,
			execute: query => sql`
				SELECT ${app} AS app, root.runtime, run.name, min(${query.last}, CAST(run.start / ${query.slot} AS INTEGER)) AS at,
					json_group_array(run.id) AS id,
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
				-- Looked up from the run: every release leaves a sender behind, and reading them all outweighs an hour's runs.
				) AS run CROSS JOIN resources AS root ON root.id = run.resource
				-- One of an app that is gone is told no more.
				GROUP BY 1, 2, 3, 4 HAVING app IN ${sql.in(APP_NAMES)}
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
		// The last day but for its last two hours, which what arrives late hardly changes: every look at how the apps stand reads the rest alone.
		const pastDay = yield* Effect.cachedWithTTL(
			Effect.gen(function* () {
				const now = yield* DateTime.now
				const slot = Duration.toMillis(RANGE_DURATIONS['24h']) / SLOTS
				const until = DateTime.subtract(now, {hours: 2})
				const runs = yield* listSlotRuns({
					from: DateTime.subtractDuration(now, RANGE_DURATIONS['24h']),
					last: Math.floor(DateTime.toEpochMillis(now) / slot),
					senders: Option.none(),
					slot,
					streams: false,
					until: Option.some(until)
				})
				return {runs, until}
			}),
			keptAWhile
		)
		// A range as every release lived it, or these senders alone.
		const readRange = Effect.fnUntraced(function* (
			range: Range,
			asked: {readonly senders: Option.Option<readonly number[]>; readonly streams: boolean}
		) {
			// Only a day is drawn, so any other is counted in one slot.
			const count = range === '24h' ? SLOTS : 1
			const slot = Duration.toMillis(RANGE_DURATIONS[range]) / count
			const now = yield* DateTime.now
			const cutoff = DateTime.subtractDuration(now, RANGE_DURATIONS[range])
			const settledBefore = DateTime.subtractDuration(now, Duration.minutes(1))
			const settled = {cutoff: DateTime.toEpochMillis(cutoff), settledBefore: DateTime.toEpochMillis(settledBefore)}
			const last = Math.floor(DateTime.toEpochMillis(now) / slot)
			// A query holds the server up until it ends, so none reads more than a day and others get their turn before each. A release's runs are few and found by its senders, so all of them hold nobody up.
			const past = yield* range === '24h' && Option.isNone(asked.senders) && !asked.streams
				? pastDay
				: Effect.succeed({runs: [], until: cutoff})
			const days = Option.isSome(asked.senders) ? 1 : Math.ceil(Duration.toDays(RANGE_DURATIONS[range]))
			const recent = yield* pipe(
				Array.makeBy(days, day => DateTime.add(past.until, {days: day})),
				Effect.forEach(
					(from, day) =>
						Effect.andThen(
							Effect.yieldNow,
							listSlotRuns({
								...asked,
								from,
								last,
								slot,
								until: Number.increment(day) < days ? Option.some(DateTime.add(from, {days: 1})) : Option.none()
							})
						),
					{concurrency: 1}
				),
				Effect.map(Array.flatten)
			)
			const runs = [...past.runs, ...recent]
			const hour = {...settled, cutoff: DateTime.toEpochMillis(DateTime.subtractDuration(now, Duration.hours(1)))}
			const drawn = count === 1 ? [] : runs
			return {
				counted: Array.map(talliesOf(runs, settled), found => countedRuns(found.key, found.tally)),
				cutoff,
				// The range starts inside the slot before the first drawn.
				first: last - Number.decrement(count),
				hour: usesOf(
					Array.filter(drawn, found => found.at >= Math.floor(hour.cutoff / slot)),
					hour
				),
				settledBefore,
				slot,
				uses: pipe(
					Array.groupBy(drawn, found => `${found.at}`),
					Record.values,
					Array.flatMap(some => Array.map(usesOf(some, settled), Struct.assign({at: some[0].at})))
				)
			}
		})
		// A range read a moment ago answers whoever asks next: a second for an hour, twenty for the longer ones. One that could not be read is read again.
		const ranges = yield* Cache.makeWith((range: Range) => readRange(range, {senders: Option.none(), streams: false}), {
			capacity: 6,
			timeToLive: (exit, range) =>
				Exit.isSuccess(exit)
					? pipe(RANGE_DURATIONS[range], Duration.divideUnsafe(3600), Duration.min(Duration.seconds(20)))
					: 0
		})
		// The last day beside what each of its operations usually takes. That hardly moves within a day and costs far more to read than the day itself, so it is read again every ten minutes, and at once for an operation new since.
		const known = yield* Ref.make({asked: HashSet.empty<string>(), until: DateTime.makeUnsafe(0), usual: {}})
		const readDay = Effect.gen(function* () {
			const frame = yield* Cache.get(ranges, '24h')
			const now = yield* DateTime.now
			const held = yield* Ref.get(known)
			const before = DateTime.isLessThan(now, held.until)
				? held
				: {asked: HashSet.empty<string>(), until: DateTime.add(now, {minutes: 10}), usual: {}}
			const missing = pipe(
				frame.counted,
				Array.map(Struct.get('key')),
				Array.filter(key => !HashSet.has(before.asked, OperationKey.id(key)))
			)
			const usual = {...before.usual, ...(yield* readUsual(missing, frame))}
			yield* Ref.set(known, {
				asked: HashSet.union(before.asked, HashSet.fromIterable(Array.map(missing, OperationKey.id))),
				until: before.until,
				usual
			})
			return {...frame, usual} satisfies RangeFrame
		})
		const listQuarterRuns = SqlSchema.findAll({
			Request: Schema.Struct({first: Schema.Int, last: Schema.Int}),
			Result: QuarterRuns,
			execute: query => sql`
				SELECT ${app} AS app, counted.quarter, sum(counted.runs) AS runs FROM (
					SELECT CAST(traces.start / ${QUARTER_MS} AS INTEGER) AS quarter, traces.resource, count(*) AS runs
					FROM traces WHERE ${operationTrace} AND traces.start >= ${query.first * QUARTER_MS} AND traces.start < ${Number.increment(query.last) * QUARTER_MS}
					GROUP BY 1, 2
				) AS counted CROSS JOIN resources AS root ON root.id = counted.resource
				GROUP BY 1, 2 HAVING app IN ${sql.in(APP_NAMES)}
			`
		})
		const listHeard = SqlSchema.findAll({
			Request: Schema.Int,
			Result: HeardQuarter,
			execute: from => sql`SELECT quarter FROM heard WHERE quarter >= ${from}`
		})
		// The week but for its last two hours, which what arrives late hardly changes.
		const pastWeek = yield* Effect.cachedWithTTL(
			Effect.gen(function* () {
				const last = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / QUARTER_MS)
				const until = last - 2 * HOUR_QUARTERS
				return {runs: yield* listQuarterRuns({first: weekFrom(last), last: until}), until}
			}),
			keptAWhile
		)
		// How often each app ran in every quarter of an hour of the last week, and the quarters Scope was there to hear in, this one among them.
		const readWeek = Effect.gen(function* () {
			const last = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / QUARTER_MS)
			const from = weekFrom(last)
			yield* sql`INSERT INTO heard (quarter) VALUES (${last}) ON CONFLICT DO NOTHING`
			yield* sql`DELETE FROM heard WHERE quarter < ${from}`
			const heard = yield* listHeard(from)
			const past = yield* pastWeek
			const recent = yield* listQuarterRuns({first: Number.increment(past.until), last})
			return {
				from,
				heard: HashSet.fromIterable(Array.map(heard, Struct.get('quarter'))),
				last,
				runs: [...past.runs, ...recent]
			} satisfies Week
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
			const usual = yield* readUsual(asked.streams ? [] : Array.map(page.items, Struct.get('key')), range)
			const runs = Array.flatMap(page.items, counted => [counted.slowest, ...Option.toArray(counted.newestFailure)])
			return {
				nextOffset: page.nextOffset,
				operations: foundOperations(page.items, usual, yield* listFailures(Array.map(runs, Struct.get('id'))))
			}
		})
		return {
			...diagnosticReads(sql),
			// The last day, which every app's health is read from.
			day: readDay,
			readOperations,
			week: readWeek
		}
	})
}) {
	static readonly migrations = layerMigrations('telemetry_migrations', migrations)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
