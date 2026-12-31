import {
	Array,
	Cache,
	Clock,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Number,
	Option,
	Record,
	Schema,
	Struct,
	pipe
} from 'effect'

import type {SqlClient, Statement} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {APP_NAMES} from '@deslop/components/apps'
import {DAY_QUARTERS, HOUR_QUARTERS, QUARTER_MS, WEEK_DAYS, weekFrom} from '@deslop/components/squares'
import {HOURS} from '@deslop/components/wall'

import {HeardQuarter, OperationKey, QuarterRuns, StaleQuarter, StoredUsual} from './contract.ts'
import type {Usual} from './range.ts'
import {rankOf, sortedOf} from './runs.ts'
import {BASELINE_MIN_SAMPLES} from './shared.ts'

// What an operation usually takes is read from this many of its newest passing runs.
const BASELINE_RUNS = 100

// What one operation ran in one hour of the day, the oldest being 0, and what half its runs stayed within.
export type HourUse = ReturnType<typeof usesOf>[number] & {readonly at: number}

// The last day of every operation by hours, each four quarters of an hour and the last with the one under way, and what each operation usually took in the week before; nothing for one without enough earlier runs to tell.
export type Day = {readonly from: DateTime.Utc; readonly uses: readonly HourUse[]; readonly usual: Usual}

// How long one operation's passing runs took, by quarters, the newest first.
const PASSING_RUNS = Schema.Struct({
	...Struct.pick(QuarterRuns.fields, ['app', 'name', 'runtime']),
	passed: pipe(Schema.Finite, Schema.Array, Schema.Array, Schema.fromJsonString)
})

// How often an app ran in one quarter of an hour, counted from 1970.
const APP_QUARTER = Schema.Struct(Struct.pick(QuarterRuns.fields, ['app', 'quarter', 'runs']))

// The last week by quarters of an hour, up to the one under way, and those Scope was there to hear in.
export type Week = {
	readonly from: number
	readonly heard: HashSet.HashSet<number>
	readonly last: number
	readonly runs: readonly (typeof APP_QUARTER.Type)[]
}

function percentileOf(durations: readonly number[], percent: number) {
	return Duration.millis(rankOf(sortedOf(durations), percent))
}

// What each operation did in these quarters together.
export function usesOf(rows: readonly QuarterRuns[]) {
	return pipe(
		Array.groupBy(rows, OperationKey.id),
		Record.values,
		Array.map(same => ({
			key: OperationKey.make(Struct.pick(same[0], ['app', 'name', 'runtime'])),
			runs: Number.sumAll(Array.map(same, Struct.get('runs'))),
			typicalMs: percentileOf(
				Array.flatMap(same, row => [...row.passed, ...row.failed]),
				50
			)
		}))
	)
}

// What three in four of an operation's newest passing runs stayed within, given by quarters, the newest first; none where they are too few to tell.
export function usualBefore(quarters: readonly (readonly number[])[]) {
	return pipe(
		Array.flatten(quarters),
		Array.take(BASELINE_RUNS),
		Option.liftPredicate(passed => passed.length >= BASELINE_MIN_SAMPLES),
		Option.map(passed => percentileOf(passed, 75))
	)
}

// Every operation's runs by quarter of an hour. An export marks the quarters its runs are in and the next look counts those again, so a look costs what changed since the last one and never the whole history.
export const quarterReads = Effect.fnUntraced(function* (
	sql: SqlClient.SqlClient,
	counted: {
		readonly app: Statement.Fragment
		readonly operationTrace: Statement.Fragment
		readonly settledAt: (before: number) => Statement.Fragment
	}
) {
	const table = sql(QuarterRuns.table)
	const stale = sql(StaleQuarter.table)
	const listStale = SqlSchema.findAll({
		Request: Schema.Void,
		Result: StaleQuarter,
		execute: () => sql`SELECT quarter FROM ${stale} ORDER BY quarter`
	})
	const count = Effect.fnUntraced(function* (quarter: number, now: number) {
		// A run whose root is still to come is counted a minute after it began, so its quarter stays marked until then.
		const settled = counted.settledAt(now - Duration.toMillis('1 minute'))
		const within = sql`${counted.operationTrace} AND traces.start >= ${quarter * QUARTER_MS}
			AND traces.start < ${Number.increment(quarter) * QUARTER_MS}`
		yield* sql`DELETE FROM ${table} WHERE quarter = ${quarter}`
		yield* sql`
			INSERT INTO ${table} (quarter, app, runtime, name, runs, passes, passed, failed)
			SELECT ${quarter}, ${counted.app} AS app, root.runtime, traces.name, count(*), sum(traces.broken IS NULL),
				json_group_array(traces.duration ORDER BY traces.start DESC, traces.id DESC) FILTER (WHERE traces.broken IS NULL),
				json_group_array(traces.duration ORDER BY traces.start DESC, traces.id DESC) FILTER (WHERE traces.broken IS NOT NULL)
			FROM traces CROSS JOIN resources AS root ON root.id = traces.resource
			WHERE ${within} AND ${settled}
			-- One of an app that is gone is told no more.
			GROUP BY 2, 3, 4 HAVING app IN ${sql.in(APP_NAMES)}
		`
		yield* sql`DELETE FROM ${stale} WHERE quarter = ${quarter}
			AND NOT EXISTS (SELECT 1 FROM traces WHERE ${within} AND NOT ${settled})`
	}, sql.withTransaction)
	const listHour = SqlSchema.findAll({
		Request: Schema.Int,
		Result: QuarterRuns,
		execute: first => sql`SELECT * FROM ${table} WHERE quarter >= ${first} AND quarter < ${first + HOUR_QUARTERS}`
	})
	// Every hour by its first quarter. A day moves on by a quarter, so its hours are those of the day an hour before it, but the last.
	const hours = yield* Cache.make({
		capacity: DAY_QUARTERS + HOUR_QUARTERS,
		lookup: (first: number) => Effect.map(listHour(first), usesOf)
	})
	// The quarter under way, once every one that changed since the last look is counted again. A query holds the server up until it ends, so others get their turn between two.
	const current = Effect.fnUntraced(function* () {
		const now = yield* Clock.currentTimeMillis
		const last = Math.floor(now / QUARTER_MS)
		const oldest = weekFrom(last) - DAY_QUARTERS
		yield* sql`DELETE FROM ${stale} WHERE quarter < ${oldest}`
		yield* sql`DELETE FROM ${table} WHERE quarter < ${oldest}`
		const marked = yield* listStale()
		yield* Effect.annotateCurrentSpan('quarters', marked.length)
		for (const row of marked) {
			yield* Effect.yieldNow
			yield* count(row.quarter, now)
			// The hours it is in, wherever a day begins.
			for (const back of Array.range(0, Number.decrement(HOUR_QUARTERS))) {
				yield* Cache.invalidate(hours, row.quarter - back)
			}
		}
		return last
	}, Effect.withSpan('Telemetry.count'))
	const listPassing = SqlSchema.findAll({
		Request: Schema.Int,
		Result: PASSING_RUNS,
		// As many quarters back as hold the runs asked for, the newest first.
		execute: until => sql`
			WITH counted AS (
				SELECT *, sum(passes) OVER (
					PARTITION BY app, runtime, name ORDER BY quarter DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
				) AS newer FROM (
					SELECT quarter, app, runtime, name, passes FROM ${table} INDEXED BY quarters_by_runs
					WHERE quarter >= ${until - WEEK_DAYS * DAY_QUARTERS} AND quarter < ${until} AND passes > 0
				)
			)
			SELECT app, runtime, name, json_group_array(json(passed) ORDER BY quarter DESC) AS passed FROM counted JOIN ${table} USING (quarter, app, runtime, name)
			WHERE ifnull(newer, 0) < ${BASELINE_RUNS} GROUP BY app, runtime, name
		`
	})
	const listWeek = SqlSchema.findAll({
		Request: Schema.Int,
		Result: APP_QUARTER,
		execute: from =>
			sql`SELECT app, quarter, sum(runs) AS runs FROM ${table} INDEXED BY quarters_by_runs WHERE quarter >= ${from} GROUP BY quarter, app`
	})
	const listHeard = SqlSchema.findAll({
		Request: Schema.Int,
		Result: HeardQuarter,
		execute: from => sql`SELECT quarter FROM ${sql(HeardQuarter.table)} WHERE quarter >= ${from}`
	})
	const stored = sql(StoredUsual.table)
	const findUsual = SqlSchema.findOneOption({
		Request: Schema.Int,
		Result: StoredUsual,
		execute: quarter => sql`SELECT * FROM ${stored} WHERE quarter = ${quarter}`
	})
	const readUsual = Effect.fnUntraced(function* (quarter: number) {
		const usual = Record.getSomes(
			Record.fromIterableWith(yield* listPassing(quarter), row => [OperationKey.id(row), usualBefore(row.passed)])
		)
		yield* sql`DELETE FROM ${stored}`
		yield* sql`INSERT INTO ${stored} ${sql.insert(yield* Schema.encodeEffect(StoredUsual)(StoredUsual.make({quarter, usual})))}`
		return usual
	}, sql.withTransaction)
	// What each operation usually took before a day moves only as the day does, once a quarter.
	const usuals = yield* Cache.make({
		capacity: 1,
		lookup: (first: number) =>
			Effect.flatMap(
				findUsual(first),
				Option.match({onNone: () => readUsual(first), onSome: found => Effect.succeed(found.usual)})
			)
	})
	return {
		day: Effect.gen(function* () {
			const first = (yield* current()) - Number.decrement(DAY_QUARTERS)
			const uses = yield* pipe(
				Array.makeBy(HOURS, at => first + at * HOUR_QUARTERS),
				Effect.forEach(hour => Cache.get(hours, hour), {concurrency: 1}),
				Effect.map(Array.flatMap((ran, at) => Array.map(ran, Struct.assign({at}))))
			)
			return {from: DateTime.makeUnsafe(first * QUARTER_MS), uses, usual: yield* Cache.get(usuals, first)} satisfies Day
		}),
		// How often each app ran in every quarter of an hour of the last week, and the quarters Scope was there to hear in, this one among them.
		week: Effect.gen(function* () {
			const last = yield* current()
			const from = weekFrom(last)
			yield* sql`INSERT INTO ${sql(HeardQuarter.table)} (quarter) VALUES (${last}) ON CONFLICT DO NOTHING`
			yield* sql`DELETE FROM ${sql(HeardQuarter.table)} WHERE quarter < ${from}`
			const heard = yield* listHeard(from)
			return {
				from,
				heard: HashSet.fromIterable(Array.map(heard, Struct.get('quarter'))),
				last,
				runs: yield* listWeek(from)
			} satisfies Week
		})
	}
})
