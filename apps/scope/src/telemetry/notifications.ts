import {Array, Clock, DateTime, Duration, Effect, Function, Option, Schema, Stream, String, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {countOf, durationOf, inZone, spanOf, windowOf} from '@deslop/components/format'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'

import {appName, Runtime, ServiceName} from './contract.ts'

// A route fails with three failures across two minutes of the last ten, and recovers after ten minutes without one; it is slow when three complete minutes in a row ran mostly over two seconds.
export const RULES = {failures: 3, minutes: 2, quiet: Duration.minutes(10), slow: Duration.seconds(2)} as const

// One identified route's last hour: its failures, the newest failing run and the minutes it ran slow.
export class RouteIncident extends Schema.Class<RouteIncident, {readonly brand: unique symbol}>('scope/RouteIncident')({
	error: Schema.OptionFromNullOr(Schema.String),
	failingMinutes: Schema.Int,
	failingSpan: Schema.OptionFromNullOr(Schema.String),
	failures: Schema.Int,
	firstFailure: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	// Distinct minutes with a failure in the whole hour: an incident that ever met the rule.
	hourMinutes: Schema.Int,
	lastFailure: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	name: Schema.String,
	// The last failure before the last ten minutes: an incident goes on only while failures follow each other within ten minutes.
	priorFailure: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	recentFailures: Schema.Int,
	recentRuns: Schema.Int,
	runtime: Runtime,
	service: ServiceName,
	slow: Schema.BooleanFromBit,
	slowRuns: Schema.Int,
	slowWindowRuns: Schema.Int,
	span: Schema.OptionFromNullOr(Schema.String),
	trace: Schema.OptionFromNullOr(Schema.String)
}) {}

// Only completed, identified operations, read per route over the last hour and ten minutes, to the last whole minute.
export const routeIncidents = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const end = Math.floor((yield* Clock.currentTimeMillis) / 60_000) * 60_000
	const recent = end - Duration.toMillis(RULES.quiet)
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
			), newest AS (
				SELECT service, runtime, name, lower(hex(traceId)) AS trace, lower(hex(broken)) AS span, failingSpan, error,
					row_number() OVER (PARTITION BY service, runtime, name ORDER BY start DESC) AS position
				FROM runs WHERE failed
			)
			SELECT runs.service, runs.runtime, runs.name,
				sum(failed AND start >= ${recent}) AS recentFailures, sum(start >= ${recent}) AS recentRuns,
				count(DISTINCT CASE WHEN failed AND start >= ${recent} THEN CAST(start / 60000 AS INTEGER) END) AS failingMinutes,
				sum(failed) AS failures,
				count(DISTINCT CASE WHEN failed THEN CAST(start / 60000 AS INTEGER) END) AS hourMinutes, CAST(max(CASE WHEN failed THEN start END) AS INTEGER) AS lastFailure,
				CAST(min(CASE WHEN failed AND start >= ${recent} THEN start END) AS INTEGER) AS firstFailure,
				CAST(max(CASE WHEN failed AND start < ${recent} THEN start END) AS INTEGER) AS priorFailure,
				coalesce(slowness.slow, 0) AS slow, coalesce(slowness.slowRuns, 0) AS slowRuns,
				coalesce(slowness.slowWindowRuns, 0) AS slowWindowRuns,
				newest.trace, newest.span, newest.failingSpan, newest.error
			FROM runs
			LEFT JOIN slowness USING (service, runtime, name)
			LEFT JOIN newest ON newest.service = runs.service AND newest.runtime = runs.runtime
				AND newest.name = runs.name AND newest.position = 1
			GROUP BY runs.service, runs.runtime, runs.name
			HAVING failures > 0 OR coalesce(slowness.slow, 0)`
	})()
})

function routeOf(route: RouteIncident) {
	return `${route.service}:${route.runtime}:${route.name}`
}

// What links a route's notices to Scope: its operation in its app.
function queryOf(route: RouteIncident) {
	return `operation=${encodeURIComponent(route.name)}&source=${encodeURIComponent(appName(route.service))}`
}

// A failing route opens an active notice with Mute; once ten minutes pass without a failure, a passive recovery replaces it.
function failureNotice(route: RouteIncident, now: DateTime.Utc) {
	const app = appName(route.service)
	const recentlyFailed = Option.exists(
		route.lastFailure,
		DateTime.isGreaterThanOrEqualTo(DateTime.subtractDuration(now, RULES.quiet))
	)
	// A failure after ten quiet minutes starts afresh and must meet the rule on its own.
	const continuing = Option.exists(Option.all({first: route.firstFailure, prior: route.priorFailure}), found =>
		pipe(found.prior, DateTime.distance(found.first), Duration.isLessThan(RULES.quiet))
	)
	const id = NoticeId.make(`failing:${routeOf(route)}`)
	if (
		(route.recentFailures >= RULES.failures && route.failingMinutes >= RULES.minutes) ||
		(recentlyFailed && continuing && route.failures >= RULES.failures && route.hourMinutes >= RULES.minutes)
	) {
		const cause = Option.match(Option.all({error: route.error, span: route.failingSpan}), {
			onNone: Function.constant(''),
			onSome: found => ` · ${String.slice(found.error, 0, 80)} in ${found.span}`
		})
		const since = Option.match(route.firstFailure, {
			onNone: Function.constant(''),
			onSome: first => ` since ${inZone(first, 'minute')}`
		})
		return Option.some(
			Notice.make({
				actions: Option.some('mute'),
				audience: 'members',
				body: `${app} · ${route.recentFailures} of ${countOf(route.recentRuns, 'run', 'runs')} failed${since}${cause}`,
				id,
				// The newest failing run, its failing span open.
				path: Option.some(
					Option.match(Option.all({span: route.span, trace: route.trace}), {
						onNone: () => `/?${queryOf(route)}`,
						onSome: found => `/?${queryOf(route)}&trace=${found.trace}&span=${found.trace}:${found.span}`
					})
				),
				thread: 'failures',
				title: `${route.name} is failing`
			})
		)
	}
	if (recentlyFailed || route.failures < RULES.failures || route.hourMinutes < RULES.minutes) return Option.none()
	return Option.some(
		Notice.make({
			audience: 'members',
			body: `${app} · no failures for ${spanOf(RULES.quiet)}`,
			id,
			level: 'passive',
			path: Option.some(`/?${queryOf(route)}`),
			replaces: true,
			thread: 'failures',
			title: `${route.name} recovered`
		})
	)
}

export function scopeNotices(routes: readonly RouteIncident[], now: DateTime.Utc) {
	return Array.flatMap(routes, route =>
		Array.getSomes([
			failureNotice(route, now),
			// A slow route is passive and opens the route's latency.
			Option.liftPredicate(
				Notice.make({
					audience: 'members',
					body: `${appName(route.service)} · ${route.slowRuns} of ${countOf(route.slowWindowRuns, 'run', 'runs')} took over ${durationOf(RULES.slow)} in the last ${windowOf(Duration.minutes(3))}`,
					id: NoticeId.make(`slow:${routeOf(route)}`),
					level: 'passive',
					path: Option.some(`/?${queryOf(route)}`),
					thread: 'slow',
					title: `${route.name} is slow`
				}),
				() => route.slow
			)
		])
	)
}

export const scopeNotifications = layerNotifications({
	app: 'scope',
	cooldown: '30 minutes',
	eligible: Function.constTrue,
	events: Stream.tick('1 minute'),
	read: () => Effect.zipWith(routeIncidents, DateTime.now, scopeNotices)
})
