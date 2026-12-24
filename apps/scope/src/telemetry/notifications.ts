import {Array, Clock, Duration, Effect, Number, Option, Schema} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, durationOf, spanOf, windowOf} from '@deslop/components/format'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {Runtime} from '@deslop/runtime/shared/activity'
import {tilePath} from '@deslop/runtime/shared/wall'

import {ReleaseVersion, ServiceName, TraceId, appName} from './contract.ts'
import {causeOf} from './shared.ts'

// A route fails with three failures across two minutes of ten, goes on failing while failures follow each other within ten minutes, and recovers after ten minutes without one; it is slow when three complete minutes in a row ran mostly over two seconds.
export const RULES = {failures: 3, minutes: 2, quiet: Duration.minutes(10), slow: Duration.seconds(2)} as const

// One time a route kept failing: what its alert opens and closes on, and the hours a tile shows red.
export class Incident extends Schema.Class<Incident, {readonly brand: unique symbol}>('scope/Incident')({
	chainEnd: Schema.DateTimeUtcFromMillis,
	chainStart: Schema.DateTimeUtcFromMillis,
	name: Schema.String,
	// The route's latest, the one its notice tells of.
	newest: Schema.BooleanFromBit,
	open: Schema.BooleanFromBit,
	runtime: Runtime,
	service: ServiceName
}) {}

// One identified route's failure incident and last hour: the chain of failures it is in, the newest failing run and the minutes it ran slow.
export class RouteIncident extends Schema.Class<RouteIncident, {readonly brand: unique symbol}>('scope/RouteIncident')({
	// What the incident's notice is known by: its first failure, or zero past a week, as that failure is not kept for ever.
	chainId: Schema.OptionFromNullOr(Schema.Finite),
	// The first failure of the route's latest incident.
	chainStart: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	error: Schema.OptionFromNullOr(Schema.String),
	failingSpan: Schema.OptionFromNullOr(Schema.String),
	// Of the runs that started within the last hour.
	hourFailures: Schema.Int,
	hourRuns: Schema.Int,
	name: Schema.String,
	open: Schema.BooleanFromBit,
	runtime: Runtime,
	service: ServiceName,
	slow: Schema.BooleanFromBit,
	slowRuns: Schema.Int,
	slowWindowRuns: Schema.Int,
	trace: Schema.OptionFromNullOr(TraceId),
	// The release its newest failing run came from.
	version: Schema.OptionFromNullOr(ReleaseVersion)
}) {}

// Every incident of the last day: a chain of failures of completed, identified operations, each less than ten minutes after the one before, that met the rule once. Chains are read as far back as any failure is kept, so a long one keeps its first failure and the id it opened with.
const listIncidents = Effect.fnUntraced(function* (end: number) {
	const sql = yield* SqlClient.SqlClient
	const quiet = Duration.toMillis(RULES.quiet)
	// The rule's window in whole minutes: a failure meets it with the failures of the nine minutes before its own.
	const window = Number.decrement(Math.floor(Duration.toMinutes(RULES.quiet)))
	return yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Incident,
		execute: () => sql`WITH fails AS (
				SELECT r.service, r.runtime, t.name, t.start, CAST(t.start / 60000 AS INTEGER) AS minute,
					t.start - lag(t.start) OVER (PARTITION BY r.service, r.runtime, t.name ORDER BY t.start) AS gap
				FROM traces t INDEXED BY traces_by_operation_failure JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				JOIN spans f ON f.trace = t.id AND f.span = t.broken
				WHERE t.broken IS NOT NULL AND NOT t.waits AND t.rooted AND s.identified AND s.duration IS NOT NULL AND f.identified
				AND t.start < ${end} AND t.name NOT LIKE '% (no route)'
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
				${end} - max(start) < ${quiet} AS open,
				row_number() OVER (PARTITION BY service, runtime, name ORDER BY chain DESC) = 1 AS newest
			FROM met GROUP BY service, runtime, name, chain
			-- A recovery is told for a day.
			HAVING max(meets) AND max(start) >= ${end - Duration.toMillis(Duration.days(1))}`
	})()
})

// Every route with an incident or running slow, among those that ran in the last hour and ten minutes.
const listRoutes = Effect.fnUntraced(function* (end: number, incidents: readonly Incident[]) {
	const sql = yield* SqlClient.SqlClient
	return yield* SqlSchema.findAll({
		Request: Schema.Struct({incidents: Schema.fromJsonString(Schema.Array(Incident))}),
		Result: RouteIncident,
		execute: asked => sql`WITH runs AS MATERIALIZED (
				SELECT r.service, r.runtime, r.version, t.name, t.start, t.traceId, t.broken,
					(t.broken IS NOT NULL AND coalesce(f.identified, 0)) AS failed,
					s.duration >= ${Duration.toMillis(RULES.slow)} AS slow, f.name AS failingSpan, coalesce(f.error, f.exception) AS error
				FROM traces t INDEXED BY traces_by_start JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				LEFT JOIN spans f ON f.trace = t.id AND f.span = t.broken
				WHERE NOT t.waits AND t.rooted AND s.identified AND s.duration IS NOT NULL
				AND t.start >= ${end - 4_200_000} AND t.start < ${end} AND t.name NOT LIKE '% (no route)'
			), minutes AS (
				SELECT service, runtime, name, count(*) AS runs, sum(slow) AS slowCount FROM runs
				WHERE start >= ${end - 180_000} GROUP BY service, runtime, name, CAST(start / 60000 AS INTEGER)
			), slowness AS (
				SELECT service, runtime, name, sum(runs >= 3 AND 2 * slowCount >= runs) = 3 AS slow,
					sum(slowCount) AS slowRuns, sum(runs) AS slowWindowRuns
				FROM minutes GROUP BY service, runtime, name
			), chains AS MATERIALIZED (
				SELECT value ->> 'service' AS service, value ->> 'runtime' AS runtime, value ->> 'name' AS name,
					value ->> 'chainStart' AS chainStart, value ->> 'open' AS open,
					iif(value ->> 'chainEnd' - value ->> 'chainStart' > ${Duration.toMillis(Duration.weeks(1))}, 0, value ->> 'chainStart') AS chainId
				FROM json_each(${asked.incidents}) WHERE value ->> 'newest'
			), newest AS (
				SELECT service, runtime, name, lower(hex(traceId)) AS trace, failingSpan, error, version,
					row_number() OVER (PARTITION BY service, runtime, name ORDER BY start DESC) AS position
				FROM runs WHERE failed
			)
			SELECT runs.service, runs.runtime, runs.name, chains.chainStart, chains.chainId,
				coalesce(chains.open, 0) AS open,
				coalesce(slowness.slow, 0) AS slow, coalesce(slowness.slowRuns, 0) AS slowRuns,
				coalesce(slowness.slowWindowRuns, 0) AS slowWindowRuns,
				sum(runs.start >= ${end - 3_600_000}) AS hourRuns, sum(runs.start >= ${end - 3_600_000} AND runs.failed) AS hourFailures,
				newest.trace, newest.failingSpan, newest.error, newest.version
			FROM runs
			LEFT JOIN slowness USING (service, runtime, name)
			LEFT JOIN chains ON chains.service = runs.service AND chains.runtime = runs.runtime AND chains.name = runs.name
			LEFT JOIN newest ON newest.service = runs.service AND newest.runtime = runs.runtime
				AND newest.name = runs.name AND newest.position = 1
			GROUP BY runs.service, runs.runtime, runs.name
			HAVING chains.chainStart IS NOT NULL OR coalesce(slowness.slow, 0)`
	})({incidents})
})

// The last day's incidents and the routes they are told of, both to the last whole minute.
export const readIncidents = Effect.gen(function* () {
	const end = Math.floor((yield* Clock.currentTimeMillis) / 60_000) * 60_000
	const incidents = yield* listIncidents(end)
	return {incidents, routes: yield* listRoutes(end, incidents)}
})

function routeOf(route: RouteIncident) {
	return `${route.service}:${route.runtime}:${route.name}`
}

export function scopeNotices(routes: readonly RouteIncident[]) {
	return Array.flatMap(routes, route => {
		const title = appTitle(appName(route.service))
		// Every alert opens the tile of its app.
		const path = Option.some(tilePath(appName(route.service)))
		return Array.getSomes([
			// A chain that met the rule is an incident under its own id, from its first failure: active with Mute while failures keep coming, then replaced by a passive recovery once ten minutes pass without one. A chain that never met the rule tells nothing.
			Option.map(route.chainId, chain => {
				const id = NoticeId.make(`failing:${routeOf(route)}:${chain}`)
				if (!route.open) {
					return Notice.make({
						body: `${route.name} · no failures for ${spanOf(RULES.quiet)}`,
						id,
						level: 'passive',
						path,
						replaces: true,
						thread: 'failures',
						title: `${title} recovered`
					})
				}
				return Notice.make({
					actions: Option.some('mute'),
					body: `${countFormat.format(route.hourFailures)} of ${countOf(route.hourRuns, 'run', 'runs')} of ${route.name} failed this hour`,
					id,
					path,
					thread: 'failures',
					title: Option.match(route.failingSpan, {
						onNone: () => `${title} is failing`,
						onSome: span => `${title}: ${causeOf({error: route.error, span})}`
					})
				})
			}),
			// A slow route is passive.
			Option.liftPredicate(
				Notice.make({
					body: `${route.name} · ${route.slowRuns} of ${countOf(route.slowWindowRuns, 'run', 'runs')} took over ${durationOf(RULES.slow)} in the last ${windowOf(Duration.minutes(3))}`,
					id: NoticeId.make(`slow:${routeOf(route)}`),
					level: 'passive',
					path,
					thread: 'slow',
					title: `${title} is slow`
				}),
				() => route.slow
			)
		])
	})
}

export const scopeNotifications = layerNotifications({
	cooldown: '30 minutes',
	every: '1 minute',
	read: () => Effect.map(readIncidents, found => scopeNotices(found.routes))
})
