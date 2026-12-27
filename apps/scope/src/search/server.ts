import {Array, Context, DateTime, Effect, Layer, Number, Option, Record, Schema, Struct, Tuple, pipe} from 'effect'

import type {Statement} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {RANGE_DURATIONS} from '@deslop/components/range'

import {
	FoundTrace,
	LatencyAnswer,
	LatencySqlParams,
	LogSqlParams,
	LogsAnswer,
	TraceSqlParams,
	TracesAnswer
} from './contract.ts'
import type {FindTracesParams, ListRoutesParams, MeasureLatencyParams, SearchLogsParams} from './contract.ts'
import {logRow, pageOf, phrase, pickRoutes, routePage, tenth, traceRow} from './results.ts'

import {LOG_LEVELS, Log} from '#telemetry/contract.ts'
import {appOf} from '#telemetry/senders.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {diagnosticText} from '#telemetry/shared.ts'

// What every search is narrowed to: the app asked for and since when.
function narrowed(input: MeasureLatencyParams | FindTracesParams | SearchLogsParams) {
	return Effect.map(DateTime.now, now => ({
		app: input.app,
		cutoff: DateTime.subtractDuration(now, RANGE_DURATIONS[input.since])
	}))
}

export class Search extends Context.Service<Search>()('@deslop/scope/search/server/Search', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		function ofApp(service: Statement.Fragment, app: typeof LatencySqlParams.Encoded.app) {
			return Option.map(Option.fromNullOr(app), name => sql`${appOf(sql, service)} = ${name}`)
		}
		// Nearest-rank latency of a measured span, zero without samples.
		function percentile(percent: number) {
			return sql`coalesce(json_extract(json_group_array(sample.duration ORDER BY sample.duration),
				'$[' || max(0, (count(*) * CAST(${percent} AS INTEGER) + 99) / 100 - 1) || ']'), 0)`
		}
		// One page of traces, newest or slowest first; one more than asked tells whether a next page exists. Its text matches a span's name, attributes or error, or one of its logs, never its ids or times.
		const pageTraces = SqlSchema.findAll({
			Request: TraceSqlParams,
			Result: FoundTrace,
			execute: query => sql`
					SELECT
						lower(hex(traces.traceId)) AS id, traces.start, traces.duration, root.service, root.runtime, root.version, traces.name,
						broken.name AS broken, broken.error, broken.exception, traces.spans
					FROM traces JOIN resources AS root ON root.id = traces.resource
					LEFT JOIN spans AS broken ON broken.trace = traces.id AND broken.span = traces.broken
					WHERE ${sql.and([
						sql`NOT traces.waits`,
						sql`traces.start >= ${query.cutoff}`,
						...Array.getSomes([
							ofApp(sql`root.service`, query.app),
							Option.map(Option.fromNullOr(query.route), name => sql`traces.name = ${name}`),
							Option.map(
								Option.fromNullOr(query.span),
								// The trace alone is in range. Seek from its earliest possible child, even on a slower clock.
								name => sql`traces.id IN (SELECT trace FROM spans WHERE name = ${name} AND start >= coalesce(
									(SELECT min(early) FROM traces WHERE start >= ${query.cutoff} AND early < ${query.cutoff}), ${query.cutoff}
								))`
							),
							Option.map(
								Option.fromNullOr(query.text),
								text => sql`traces.id IN (
							SELECT spans.trace FROM span_search JOIN spans ON spans.id = span_search.rowid
							WHERE span_search MATCH ${phrase(text)}
							UNION ALL
							SELECT logs.trace FROM log_search JOIN logs ON logs.id = log_search.rowid
							WHERE log_search MATCH ${phrase(text)}
						)`
							),
							Option.liftPredicate(sql`traces.broken IS NOT NULL`, () => query.errors)
						])
					])}
					ORDER BY ${query.slowest ? sql`traces.duration DESC` : sql`traces.start DESC`}, traces.traceId DESC
					LIMIT ${Number.increment(query.limit)} OFFSET ${query.offset}
				`
		})
		const pageLogs = SqlSchema.findAll({
			Request: LogSqlParams,
			Result: Log,
			execute: query => sql`
					SELECT ${telemetry.logFacts}, logs.attributes, resources.service, resources.runtime, resources.version
					FROM logs JOIN traces ON traces.id = logs.trace JOIN resources ON resources.id = logs.resource
					WHERE ${sql.and([
						// A trace is asked for whole, whenever it ran.
						Option.match(Option.fromNullOr(query.traceId), {
							onNone: () => sql`logs.time >= ${query.cutoff}`,
							onSome: traceId => sql`traces.traceId = unhex(${traceId})`
						}),
						...Array.getSomes([
							ofApp(sql`resources.service`, query.app),
							Option.map(
								Option.fromNullOr(query.text),
								text => sql`logs.id IN (SELECT rowid FROM log_search WHERE log_search MATCH ${phrase(text)})`
							),
							Option.map(Option.fromNullOr(query.minimum), minimum => sql`logs.severity >= ${minimum}`)
						])
					])}
					ORDER BY logs.time DESC, logs.id DESC
					LIMIT ${Number.increment(query.limit)} OFFSET ${query.offset}
				`
		})
		// The spans of one name that measure work: a stream and an unrouted request are kinds of their own.
		const readLatency = SqlSchema.findOne({
			Request: LatencySqlParams,
			Result: LatencyAnswer.mapFields(fields => ({...fields, outcomes: Schema.fromJsonString(fields.outcomes)})),
			execute: query => sql`
				WITH sample AS MATERIALIZED (
				SELECT sample.duration, sample.status, iif(json_type(sample.attributes, '$.outcome') = 'text', sample.attributes ->> 'outcome', NULL) AS outcome
				FROM spans AS sample ${Option.isSome(Option.fromNullOr(query.app)) ? sql`JOIN resources ON resources.id = sample.resource` : sql``}
				WHERE sample.kind = 0 AND sample.duration IS NOT NULL AND sample.name = ${query.name} AND sample.start >= ${query.cutoff}
				AND sample.trace NOT IN dropped_traces AND ${Option.getOrElse(ofApp(sql`resources.service`, query.app), () => sql`true`)}
				)
				SELECT count(*) AS count, coalesce(sum(sample.status = 1), 0) AS failedSpans,
					coalesce(max(sample.duration), 0) AS maxMs, ${percentile(50)} AS p50Ms, ${percentile(95)} AS p95Ms, (
						SELECT json_group_object(outcome, runs) FROM (
							SELECT outcome, count(*) AS runs FROM sample WHERE outcome IS NOT NULL GROUP BY outcome
						)
					) AS outcomes
				FROM sample
			`
		})

		return {
			findTraces: Effect.fn('Search.findTraces')(function* (input: FindTracesParams) {
				const page = pageOf(
					yield* pageTraces({
						...(yield* narrowed(input)),
						...Struct.pick(input, ['errors', 'limit', 'offset', 'route', 'span', 'text']),
						slowest: input.sort === 'slowest'
					}),
					input
				)
				return TracesAnswer.make({nextOffset: page.nextOffset, traces: Array.map(page.items, traceRow)})
			}, asTelemetryError),
			listRoutes: Effect.fn('Search.listRoutes')(function* (input: ListRoutesParams) {
				return routePage(yield* telemetry.readOperations(input, pickRoutes(input)))
			}, asTelemetryError),
			// Aggregate completed action spans; return their count, failures, outcomes and durations rounded to tenths of a millisecond.
			measureLatency: Effect.fn('Search.measureLatency')(function* (input: MeasureLatencyParams) {
				const measured = yield* readLatency({...(yield* narrowed(input)), name: input.name})
				return LatencyAnswer.make({
					...Struct.pick(measured, ['count', 'failedSpans']),
					outcomes: pipe(
						Record.toEntries(measured.outcomes),
						Array.groupBy(ended => diagnosticText(ended[0])),
						Record.map(same => Number.sumAll(Array.map(same, Tuple.get(1))))
					),
					...pipe(measured, Struct.pick(['maxMs', 'p50Ms', 'p95Ms']), Record.map(tenth))
				})
			}, asTelemetryError),
			searchLogs: Effect.fn('Search.searchLogs')(function* (input: SearchLogsParams) {
				const page = pageOf(
					yield* pageLogs({
						...(yield* narrowed(input)),
						...Struct.pick(input, ['limit', 'offset', 'text']),
						minimum: Option.map(input.level, level => LOG_LEVELS[level]),
						traceId: input.trace
					}),
					input
				)
				return LogsAnswer.make({
					logs: Array.map(page.items, log => logRow(log, input.textLimit)),
					nextOffset: page.nextOffset
				})
			}, asTelemetryError)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
