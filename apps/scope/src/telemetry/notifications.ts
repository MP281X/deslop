import {Array, Clock, DateTime, Duration, Effect, Number, Option, Record, Schema, Struct, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, spanOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'

import {ReleaseVersion, Runtime, ServiceName, TraceId, appName} from './contract.ts'
import {buildOf} from './senders.ts'
import {causeOf} from './shared.ts'

// A route fails with three failures across two minutes of ten, goes on failing while failures follow each other within ten minutes, and recovers after ten minutes without one.
export const RULES = {failures: 3, minutes: 2, quiet: Duration.minutes(10)} as const

// One time a route kept failing: what its alert opens and closes on, and the hours a tile shows red.
export class Incident extends Schema.Class<Incident, {readonly brand: unique symbol}>('scope/Incident')({
	chainEnd: Schema.DateTimeUtcFromMillis,
	// What its notice is known by: its first failure, or zero past a week, as that failure is not kept for ever.
	chainId: Schema.Finite,
	chainStart: Schema.DateTimeUtcFromMillis,
	// Of the failure told of, whose release `version` is.
	error: Schema.OptionFromNullOr(Schema.String),
	// The newest failure, once quiet the newest at a step nothing has solved.
	failedAt: Schema.DateTimeUtcFromMillis,
	failingSpan: Schema.OptionFromNullOr(Schema.String),
	failures: Schema.Int,
	name: Schema.String,
	// The route's latest, the one its notice tells of.
	newest: Schema.BooleanFromBit,
	open: Schema.BooleanFromBit,
	runtime: Runtime,
	service: ServiceName,
	// Whether every step that failed in it has since passed on that route in a release newer than the last it failed in or, where successes are dropped, not failed there while such releases ran for a day.
	solved: Schema.BooleanFromBit,
	trace: Schema.OptionFromNullOr(TraceId),
	version: Schema.OptionFromNullOr(ReleaseVersion)
}) {}

// One identified route's newest incident and its last hour.
export class RouteIncident extends Schema.Class<RouteIncident, {readonly brand: unique symbol}>('scope/RouteIncident')({
	...Incident.fields,
	// Of the runs that started within the last hour.
	hourFailures: Schema.Int,
	hourRuns: Schema.Int
}) {}

// Every incident of the last week: a chain of failures of completed, identified operations, each less than ten minutes after the one before, that met the rule once. Chains are read as far back as any failure is kept, so a long one keeps its first failure and the id it opened with; the index alone says which failures can belong to one of the last week, and only those are looked up.
const listIncidents = Effect.fnUntraced(function* (end: number) {
	const sql = yield* SqlClient.SqlClient
	const quiet = Duration.toMillis(RULES.quiet)
	const build = buildOf(sql, sql`r.version`)
	const week = end - Duration.toMillis(Duration.weeks(1))
	// The rule's window in whole minutes: a failure meets it with the failures of the nine minutes before its own.
	const window = Number.decrement(Math.floor(Duration.toMinutes(RULES.quiet)))
	return yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Incident,
		execute: () => sql`WITH recent AS (
				SELECT DISTINCT name FROM traces INDEXED BY traces_by_operation_failure
				WHERE NOT waits AND broken IS NOT NULL AND start >= ${week} AND start < ${end}
			), spaced AS (
				SELECT id, name, start, start - lead(start) OVER (PARTITION BY name ORDER BY start DESC) >= ${quiet} AS apart
				FROM traces INDEXED BY traces_by_operation_failure WHERE NOT waits AND broken IS NOT NULL AND name IN recent AND start < ${end}
			), late AS (
				SELECT name, max(start) FILTER (WHERE apart AND start < ${week}) AS since
				FROM spaced GROUP BY name
			), fails AS (
				SELECT t.id, f.name AS step, actor.service AS sender, actor.runtime AS side, actor.version, r.service, r.runtime, t.name, t.start, CAST(t.start / 60000 AS INTEGER) AS minute,
					s.attributes ->> 'quiet.dropped' AS dropped,
					t.start - lag(t.start) OVER (PARTITION BY r.service, r.runtime, t.name ORDER BY t.start) AS gap
				FROM late JOIN spaced ON spaced.name = late.name AND spaced.start >= ifnull(late.since, 0)
				CROSS JOIN traces t ON t.id = spaced.id JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				JOIN spans f ON f.trace = t.id AND f.span = t.broken JOIN resources actor ON actor.id = f.resource
				WHERE t.rooted AND s.identified AND s.duration IS NOT NULL AND f.identified AND t.name NOT LIKE '% (no route)'
			), chained AS (
				SELECT *, sum(gap IS NULL OR gap >= ${quiet}) OVER (
					PARTITION BY service, runtime, name ORDER BY start ROWS UNBOUNDED PRECEDING
				) AS chain FROM fails
			), met AS MATERIALIZED (
				SELECT *, count(*) OVER within >= ${RULES.failures} AND min(minute) OVER within < minute AS meets
				FROM chained
				WINDOW within AS (PARTITION BY service, runtime, name, chain ORDER BY minute RANGE BETWEEN ${window} PRECEDING AND CURRENT ROW)
			), incidents AS MATERIALIZED (
				SELECT service, runtime, name, chain, CAST(min(start) AS INTEGER) AS chainStart, CAST(max(start) AS INTEGER) AS chainEnd,
				iif(max(start) - min(start) > ${Duration.toMillis(Duration.weeks(1))}, 0, CAST(min(start) AS INTEGER)) AS chainId,
				${end} - max(start) < ${quiet} AS open,
				row_number() OVER (PARTITION BY service, runtime, name ORDER BY chain DESC) = 1 AS newest
				FROM met GROUP BY service, runtime, name, chain
				HAVING max(meets) AND max(start) >= ${week}
			), steps AS MATERIALIZED (
				SELECT service, runtime, name, chain, step, sender, side, min(start) AS since,
					max(ifnull(${buildOf(sql, sql`version`)}, 0)) AS release
				FROM incidents JOIN met USING (service, runtime, name, chain)
				GROUP BY service, runtime, name, chain, step, sender, side
			), standing AS MATERIALIZED (
				SELECT service, runtime, name, chain, step, sender, side FROM steps WHERE NOT EXISTS (
					SELECT 1 FROM spans p INDEXED BY spans_by_name CROSS JOIN resources r ON r.id = p.resource CROSS JOIN traces t ON t.id = p.trace
					JOIN resources root ON root.id = t.resource AND root.service = steps.service AND root.runtime = steps.runtime
					WHERE NOT t.waits AND p.name = steps.step AND p.start >= steps.since AND p.start < ${end}
					AND p.status = 0 AND p.duration IS NOT NULL AND p.identified AND t.name = steps.name
					AND r.service = steps.sender AND r.runtime = steps.side AND ${build} > steps.release
				) AND NOT (
					EXISTS (SELECT 1 FROM met WHERE service = steps.service AND runtime = steps.runtime AND name = steps.name AND dropped)
					AND ${Duration.toMillis(Duration.days(1))} <= ifnull((
						SELECT max(p.start) - min(p.start) FROM resources r JOIN spans p ON p.resource = r.id
						WHERE r.service = steps.sender AND r.runtime = steps.side AND ${build} > steps.release
						AND p.start < ${end} AND p.identified AND p.trace NOT IN dropped_traces AND p.start > (
							-- A run names only its first failure, and the step may have failed after it.
							SELECT max(met.start) FROM met JOIN spans f ON f.trace = met.id AND f.status = 1 AND f.name = steps.step
							JOIN resources actor ON actor.id = f.resource AND actor.service = steps.sender AND actor.runtime = steps.side
							WHERE met.service = steps.service AND met.runtime = steps.runtime AND met.name = steps.name
						)
					), 0)
				)
			), told AS (
				-- Once it is quiet, only the steps nothing has solved count, unless all are.
				SELECT service, runtime, name, chain, id, version, CAST(max(start) AS INTEGER) AS failedAt, count(*) AS failures,
					(service, runtime, name, chain) NOT IN (SELECT service, runtime, name, chain FROM standing) AS solved
				FROM incidents JOIN met USING (service, runtime, name, chain)
				WHERE open OR (service, runtime, name, chain, step, sender, side) IN standing
				OR (service, runtime, name, chain) NOT IN (SELECT service, runtime, name, chain FROM standing)
				GROUP BY service, runtime, name, chain
			)
			SELECT i.*, told.failedAt, told.failures, told.solved,
				f.name AS failingSpan, coalesce(f.error, f.exception) AS error, lower(hex(t.traceId)) AS trace, told.version
			FROM incidents i JOIN told USING (service, runtime, name, chain) JOIN traces t ON t.id = told.id
			JOIN spans f ON f.trace = t.id AND f.span = t.broken ORDER BY i.service, i.runtime, i.name, i.chain DESC`
	})()
})

function routeId(route: {readonly name: string; readonly runtime: Runtime; readonly service: ServiceName}) {
	return `${route.service}:${route.runtime}:${route.name}`
}

// Every route with an incident, among those that ran in the last hour and ten minutes. A recovery is told for a day.
const listRoutes = Effect.fnUntraced(function* (end: number, incidents: readonly Incident[]) {
	const sql = yield* SqlClient.SqlClient
	const day = DateTime.makeUnsafe(end - Duration.toMillis(Duration.days(1)))
	const told = Array.filter(
		incidents,
		incident => incident.newest && DateTime.isGreaterThanOrEqualTo(incident.chainEnd, day)
	)
	if (Array.isReadonlyArrayEmpty(told)) return []
	const counts = Record.fromIterableBy(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct(
				Struct.pick(RouteIncident.fields, ['service', 'runtime', 'name', 'hourFailures', 'hourRuns'])
			),
			execute: () => sql`
			SELECT r.service, r.runtime, t.name, sum(t.start >= ${end - 3_600_000}) AS hourRuns,
				sum(t.start >= ${end - 3_600_000} AND coalesce(f.identified, 0)) AS hourFailures
			FROM traces t INDEXED BY traces_by_start JOIN resources r ON r.id = t.resource
			JOIN spans s ON s.trace = t.id AND s.span = t.root
			LEFT JOIN spans f ON f.trace = t.id AND f.span = t.broken
			WHERE NOT t.waits AND t.rooted AND s.identified AND s.duration IS NOT NULL
			AND t.start >= ${end - 4_200_000} AND t.start < ${end} AND t.name NOT LIKE '% (no route)'
			GROUP BY r.service, r.runtime, t.name`
		})(),
		routeId
	)
	return pipe(
		told,
		Array.map(incident =>
			pipe(
				counts,
				Record.get(routeId(incident)),
				Option.map(row => RouteIncident.make(Struct.assign(incident, row)))
			)
		),
		Array.getSomes
	)
})

// The last week's incidents and the routes they are told of, both to the last whole minute and from one state of the store, whatever arrives meanwhile.
export const readIncidents = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const end = Math.floor((yield* Clock.currentTimeMillis) / 60_000) * 60_000
	return yield* sql.withTransaction(
		Effect.gen(function* () {
			const incidents = yield* listIncidents(end)
			return {incidents, routes: yield* listRoutes(end, incidents)}
		})
	)
})

// A chain that met the rule is an incident under its own id, from its first failure: active while failures keep coming, then replaced by a passive recovery once ten minutes pass without one. A chain that never met the rule tells nothing.
export function scopeNotices(routes: readonly RouteIncident[]) {
	return Array.map(routes, route => {
		const title = appTitle(appName(route.service))
		const shared = {
			id: NoticeId.make(`failing:${routeId(route)}:${route.chainId}`),
			// Every alert opens the tile of its app.
			path: Option.some(Tile.address(appName(route.service))),
			thread: 'failures'
		}
		if (!route.open) {
			return Notice.make({
				...shared,
				body: `${route.name} · no failures for ${spanOf(RULES.quiet)}`,
				level: 'passive',
				replaces: true,
				title: `${title} recovered`
			})
		}
		return Notice.make({
			...shared,
			body: `${countFormat.format(route.hourFailures)} of ${countOf(route.hourRuns, 'run', 'runs')} of ${route.name} failed this hour`,
			title: Option.match(route.failingSpan, {
				onNone: () => `${title} is failing`,
				onSome: span => `${title}: ${causeOf({error: route.error, span})}`
			})
		})
	})
}
