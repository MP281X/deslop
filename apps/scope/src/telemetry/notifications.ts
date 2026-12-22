import {Array, Clock, DateTime, Duration, Effect, Function, Number, Option, Schema, Stream, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, durationOf, spanOf, windowOf} from '@deslop/components/format'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {Runtime} from '@deslop/runtime/shared/activity'

import {appName, ServiceName, sideOf} from './contract.ts'
import {causeOf} from './shared.ts'

// A route fails with three failures across two minutes of ten, goes on failing while failures follow each other within ten minutes, and recovers after ten minutes without one; it is slow when three complete minutes in a row ran mostly over two seconds.
export const RULES = {failures: 3, minutes: 2, quiet: Duration.minutes(10), slow: Duration.seconds(2)} as const

// One identified route's failure incident and last hour: the chain of failures it is in, the newest failing run and the minutes it ran slow.
export class RouteIncident extends Schema.Class<RouteIncident, {readonly brand: unique symbol}>('scope/RouteIncident')({
	// The route's latest incident: a chain of failures, each less than ten minutes after the one before, that met the rule once; its first failure, its count and whether it is still going.
	chainFailures: Schema.Int,
	chainStart: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	error: Schema.OptionFromNullOr(Schema.String),
	failingSpan: Schema.OptionFromNullOr(Schema.String),
	// Of the runs that started within the last hour.
	hourFailures: Schema.Int,
	hourRuns: Schema.Int,
	incident: Schema.BooleanFromBit,
	name: Schema.String,
	open: Schema.BooleanFromBit,
	runtime: Runtime,
	service: ServiceName,
	slow: Schema.BooleanFromBit,
	slowRuns: Schema.Int,
	slowWindowRuns: Schema.Int,
	span: Schema.OptionFromNullOr(Schema.String),
	trace: Schema.OptionFromNullOr(Schema.String)
}) {}

// How far back a chain of failures is followed to its first, so a long incident keeps the id it opened with. One longer still has lost its first failure to the read, and goes on under one id that no longer moves: it tells once more, and not every minute.
const CHAIN_LOOKBACK = Duration.days(1)

// Only completed, identified operations, to the last whole minute: slowness and the newest failure over the last hour and ten minutes, chains of failures over the last day.
export const routeIncidents = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const end = Math.floor((yield* Clock.currentTimeMillis) / 60_000) * 60_000
	const quiet = Duration.toMillis(RULES.quiet)
	// The rule's window in whole minutes: a failure meets it with the failures of the nine minutes before its own.
	const window = Number.decrement(Math.floor(Duration.toMinutes(RULES.quiet)))
	return yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: RouteIncident,
		execute: () => sql`WITH runs AS (
				SELECT r.service, r.runtime, t.name, t.start, t.traceId, t.broken,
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
			), fails AS (
				SELECT r.service, r.runtime, t.name, t.start, CAST(t.start / 60000 AS INTEGER) AS minute,
					t.start - lag(t.start) OVER (PARTITION BY r.service, r.runtime, t.name ORDER BY t.start) AS gap
				FROM traces t INDEXED BY traces_by_start JOIN resources r ON r.id = t.resource
				JOIN spans s ON s.trace = t.id AND s.span = t.root
				JOIN spans f ON f.trace = t.id AND f.span = t.broken
				WHERE NOT t.waits AND t.rooted AND s.identified AND s.duration IS NOT NULL AND f.identified
				AND t.start >= ${end - Duration.toMillis(CHAIN_LOOKBACK)} AND t.start < ${end} AND t.name NOT LIKE '% (no route)'
			), chained AS (
				SELECT *, sum(gap IS NULL OR gap >= ${quiet}) OVER (
					PARTITION BY service, runtime, name ORDER BY start ROWS UNBOUNDED PRECEDING
				) AS chain FROM fails
			), met AS (
				SELECT *, count(*) OVER within >= ${RULES.failures} AND min(minute) OVER within < minute AS meets
				FROM chained
				WINDOW within AS (PARTITION BY service, runtime, name, chain ORDER BY minute RANGE BETWEEN ${window} PRECEDING AND CURRENT ROW)
			), incidents AS (
				SELECT service, runtime, name, min(start) AS chainStart, count(*) AS chainFailures, max(start) AS chainEnd,
					row_number() OVER (PARTITION BY service, runtime, name ORDER BY chain DESC) AS position
				FROM met GROUP BY service, runtime, name, chain
				-- One that reaches past the read and most of the way through it met the rule before, or has failed all day without.
				HAVING max(meets) OR (min(start) < ${end - Duration.toMillis(CHAIN_LOOKBACK) + quiet}
					AND max(start) - min(start) >= ${Duration.toMillis(CHAIN_LOOKBACK) / 2})
			), chains AS (
				SELECT service, runtime, name, chainStart, chainFailures, 1 AS incident, ${end} - chainEnd < ${quiet} AS open
				FROM incidents WHERE position = 1
			), newest AS (
				SELECT service, runtime, name, lower(hex(traceId)) AS trace, lower(hex(broken)) AS span, failingSpan, error,
					row_number() OVER (PARTITION BY service, runtime, name ORDER BY start DESC) AS position
				FROM runs WHERE failed
			)
			SELECT runs.service, runs.runtime, runs.name,
				coalesce(chains.chainFailures, 0) AS chainFailures, CAST(CASE WHEN chains.chainStart < ${end - Duration.toMillis(CHAIN_LOOKBACK) + quiet}
					THEN 0 ELSE chains.chainStart END AS INTEGER) AS chainStart,
				coalesce(chains.incident, 0) AS incident, coalesce(chains.open, 0) AS open,
				coalesce(slowness.slow, 0) AS slow, coalesce(slowness.slowRuns, 0) AS slowRuns,
				coalesce(slowness.slowWindowRuns, 0) AS slowWindowRuns,
				sum(runs.start >= ${end - 3_600_000}) AS hourRuns, sum(runs.start >= ${end - 3_600_000} AND runs.failed) AS hourFailures,
				newest.trace, newest.span, newest.failingSpan, newest.error
			FROM runs
			LEFT JOIN slowness USING (service, runtime, name)
			LEFT JOIN chains ON chains.service = runs.service AND chains.runtime = runs.runtime AND chains.name = runs.name
			LEFT JOIN newest ON newest.service = runs.service AND newest.runtime = runs.runtime
				AND newest.name = runs.name AND newest.position = 1
			GROUP BY runs.service, runs.runtime, runs.name
			HAVING coalesce(chains.incident, 0) OR coalesce(slowness.slow, 0)`
	})()
})

function routeOf(route: RouteIncident) {
	return `${route.service}:${route.runtime}:${route.name}`
}

// What links a route's notices to Scope: its operation in its app, on the side its route's row has.
function queryOf(route: RouteIncident) {
	return `app=${encodeURIComponent(appName(route.service))}&operation=${encodeURIComponent(route.name)}&side=${Option.getOrElse(sideOf(route.service, route.runtime), () => route.runtime)}`
}

export function scopeNotices(routes: readonly RouteIncident[]) {
	return Array.flatMap(routes, route => {
		const title = appTitle(appName(route.service))
		return Array.getSomes([
			// A chain that met the rule is an incident under its own id, from its first failure: active with Mute while failures keep coming, then replaced by a passive recovery once ten minutes pass without one. A chain that never met the rule in its first day tells nothing.
			pipe(
				route.chainStart,
				Option.filter(() => route.incident),
				Option.map(start => {
					const id = NoticeId.make(`failing:${routeOf(route)}:${DateTime.toEpochMillis(start)}`)
					if (!route.open) {
						return Notice.make({
							audience: 'members',
							body: `${route.name} · no failures for ${spanOf(RULES.quiet)}`,
							id,
							level: 'passive',
							path: Option.some(`/?${queryOf(route)}`),
							replaces: true,
							thread: 'failures',
							title: `${title} recovered`
						})
					}
					return Notice.make({
						actions: Option.some('mute'),
						audience: 'members',
						body: `${countFormat.format(route.hourFailures)} of ${countOf(route.hourRuns, 'run', 'runs')} of ${route.name} failed this hour`,
						id,
						// The newest failing run, its failing span open.
						path: Option.some(
							Option.match(Option.all({span: route.span, trace: route.trace}), {
								onNone: () => `/?${queryOf(route)}`,
								onSome: found => `/?${queryOf(route)}&trace=${found.trace}&span=${found.trace}:${found.span}`
							})
						),
						thread: 'failures',
						title: Option.match(route.failingSpan, {
							onNone: () => `${title} is failing`,
							onSome: span => `${title}: ${causeOf({error: route.error, span})}`
						})
					})
				})
			),
			// A slow route is passive and opens the route's latency.
			Option.liftPredicate(
				Notice.make({
					audience: 'members',
					body: `${route.name} · ${route.slowRuns} of ${countOf(route.slowWindowRuns, 'run', 'runs')} took over ${durationOf(RULES.slow)} in the last ${windowOf(Duration.minutes(3))}`,
					id: NoticeId.make(`slow:${routeOf(route)}`),
					level: 'passive',
					path: Option.some(`/?${queryOf(route)}`),
					thread: 'slow',
					title: `${title} is slow`
				}),
				() => route.slow
			)
		])
	})
}

export const scopeNotifications = layerNotifications({
	app: 'scope',
	cooldown: '30 minutes',
	eligible: Function.constTrue,
	events: Stream.tick('1 minute'),
	read: () => Effect.map(routeIncidents, scopeNotices)
})
