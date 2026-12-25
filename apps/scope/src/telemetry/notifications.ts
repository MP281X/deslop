import {Array, Clock, DateTime, Duration, Effect, Number, Option, Schema, Struct} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, spanOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'

import {ReleaseVersion, Runtime, ServiceName, TraceId, appName} from './contract.ts'
import {causeOf} from './shared.ts'

// A route fails with three failures across two minutes of ten, goes on failing while failures follow each other within ten minutes, and recovers after ten minutes without one.
export const RULES = {failures: 3, minutes: 2, quiet: Duration.minutes(10)} as const

// One time a route kept failing: what its alert opens and closes on, and the hours a tile shows red.
export class Incident extends Schema.Class<Incident, {readonly brand: unique symbol}>('scope/Incident')({
	chainEnd: Schema.DateTimeUtcFromMillis,
	// What its notice is known by: its first failure, or zero past a week, as that failure is not kept for ever.
	chainId: Schema.Finite,
	chainStart: Schema.DateTimeUtcFromMillis,
	name: Schema.String,
	// The route's latest, the one its notice tells of.
	newest: Schema.BooleanFromBit,
	open: Schema.BooleanFromBit,
	runtime: Runtime,
	service: ServiceName
}) {}

// One identified route's newest incident, its last hour and its newest failing run.
export class RouteIncident extends Schema.Class<RouteIncident, {readonly brand: unique symbol}>('scope/RouteIncident')({
	...Struct.pick(Incident.fields, ['chainId', 'chainStart', 'name', 'open', 'runtime', 'service']),
	error: Schema.OptionFromNullOr(Schema.String),
	failingSpan: Schema.OptionFromNullOr(Schema.String),
	// Of the runs that started within the last hour.
	hourFailures: Schema.Int,
	hourRuns: Schema.Int,
	trace: Schema.OptionFromNullOr(TraceId),
	// The release its newest failing run came from.
	version: Schema.OptionFromNullOr(ReleaseVersion)
}) {}

// Every incident of the last week: a chain of failures of completed, identified operations, each less than ten minutes after the one before, that met the rule once. Chains are read as far back as any failure is kept, so a long one keeps its first failure and the id it opened with; the index alone says which failures can belong to one of the last week, and only those are looked up.
const listIncidents = Effect.fnUntraced(function* (end: number) {
	const sql = yield* SqlClient.SqlClient
	const quiet = Duration.toMillis(RULES.quiet)
	const week = end - Duration.toMillis(Duration.weeks(1))
	// The rule's window in whole minutes: a failure meets it with the failures of the nine minutes before its own.
	const window = Number.decrement(Math.floor(Duration.toMinutes(RULES.quiet)))
	return yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Incident,
		execute: () => sql`WITH spaced AS (
				SELECT id, name, start, start - lag(start) OVER (PARTITION BY name ORDER BY start) >= ${quiet} AS apart
				FROM traces INDEXED BY traces_by_operation_failure WHERE NOT waits AND broken IS NOT NULL AND start < ${end}
			), late AS (
				SELECT name, max(start) FILTER (WHERE apart AND start < ${week}) AS since
				FROM spaced GROUP BY name HAVING max(start) >= ${week}
			), fails AS (
				SELECT r.service, r.runtime, t.name, t.start, CAST(t.start / 60000 AS INTEGER) AS minute,
					t.start - lag(t.start) OVER (PARTITION BY r.service, r.runtime, t.name ORDER BY t.start) AS gap
				FROM late JOIN spaced ON spaced.name = late.name AND spaced.start >= ifnull(late.since, 0)
				CROSS JOIN traces t ON t.id = spaced.id JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				JOIN spans f ON f.trace = t.id AND f.span = t.broken
				WHERE t.rooted AND s.identified AND s.duration IS NOT NULL AND f.identified AND t.name NOT LIKE '% (no route)'
			), chained AS (
				SELECT *, sum(gap IS NULL OR gap >= ${quiet}) OVER (
					PARTITION BY service, runtime, name ORDER BY start ROWS UNBOUNDED PRECEDING
				) AS chain FROM fails
			), met AS (
				SELECT *, count(*) OVER within >= ${RULES.failures} AND min(minute) OVER within < minute AS meets
				FROM chained
				WINDOW within AS (PARTITION BY service, runtime, name, chain ORDER BY minute RANGE BETWEEN ${window} PRECEDING AND CURRENT ROW)
			)
			SELECT service, runtime, name, CAST(min(start) AS INTEGER) AS chainStart, CAST(max(start) AS INTEGER) AS chainEnd,
				iif(max(start) - min(start) > ${Duration.toMillis(Duration.weeks(1))}, 0, CAST(min(start) AS INTEGER)) AS chainId,
				${end} - max(start) < ${quiet} AS open,
				row_number() OVER (PARTITION BY service, runtime, name ORDER BY chain DESC) = 1 AS newest
			FROM met GROUP BY service, runtime, name, chain
			HAVING max(meets) AND max(start) >= ${week}`
	})()
})

// Every route with an incident, among those that ran in the last hour and ten minutes. A recovery is told for a day.
const listRoutes = Effect.fnUntraced(function* (end: number, incidents: readonly Incident[]) {
	const sql = yield* SqlClient.SqlClient
	const day = DateTime.makeUnsafe(end - Duration.toMillis(Duration.days(1)))
	const told = Array.filter(
		incidents,
		incident => incident.newest && DateTime.isGreaterThanOrEqualTo(incident.chainEnd, day)
	)
	if (Array.isReadonlyArrayEmpty(told)) return []
	return yield* SqlSchema.findAll({
		Request: Schema.Struct({incidents: Schema.fromJsonString(Schema.Array(Incident))}),
		Result: RouteIncident,
		execute: asked => sql`WITH runs AS MATERIALIZED (
				SELECT r.service, r.runtime, r.version, t.name, t.start, t.traceId, t.broken,
					(t.broken IS NOT NULL AND coalesce(f.identified, 0)) AS failed,
					f.name AS failingSpan, coalesce(f.error, f.exception) AS error
				FROM traces t INDEXED BY traces_by_start JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				LEFT JOIN spans f ON f.trace = t.id AND f.span = t.broken
				WHERE NOT t.waits AND t.rooted AND s.identified AND s.duration IS NOT NULL
				AND t.start >= ${end - 4_200_000} AND t.start < ${end} AND t.name NOT LIKE '% (no route)'
			), recent AS (
				SELECT service, runtime, name, sum(start >= ${end - 3_600_000}) AS hourRuns,
					sum(start >= ${end - 3_600_000} AND failed) AS hourFailures
				FROM runs GROUP BY service, runtime, name
			), chains AS MATERIALIZED (
				SELECT value ->> 'service' AS service, value ->> 'runtime' AS runtime, value ->> 'name' AS name,
					value ->> 'chainStart' AS chainStart, value ->> 'chainId' AS chainId, value ->> 'open' AS open
				FROM json_each(${asked.incidents})
			), newest AS (
				-- Beside a max, SQLite takes the other columns from its row.
				SELECT service, runtime, name, lower(hex(traceId)) AS trace, failingSpan, error, version, max(start)
				FROM runs WHERE failed GROUP BY service, runtime, name
			)
			SELECT service, runtime, name, chains.chainStart, chains.chainId, chains.open,
				recent.hourRuns, recent.hourFailures,
				newest.trace, newest.failingSpan, newest.error, newest.version
			FROM recent
			JOIN chains USING (service, runtime, name)
			LEFT JOIN newest USING (service, runtime, name)
`
	})({incidents: told})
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
			id: NoticeId.make(`failing:${route.service}:${route.runtime}:${route.name}:${route.chainId}`),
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

export const scopeNotifications = layerNotifications({
	cooldown: '30 minutes',
	every: '1 minute',
	read: () => Effect.map(readIncidents, found => scopeNotices(found.routes))
})
