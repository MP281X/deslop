import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Layer,
	Number,
	Option,
	Record,
	Schema,
	String,
	Struct,
	pipe,
	Stream
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import type {AppName} from '@deslop/runtime/shared/activity'
import {liveRead} from '@deslop/runtime/shared/live-read'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {
	FoundTrace,
	LatencyAnswer,
	LatencyQuery,
	LogQuery,
	LogRow,
	LogsAnswer,
	TraceCursor,
	TraceQuery,
	TracesAnswer
} from './contract.ts'
import type {FindTracesParams, ListOperationsParams, MeasureLatencyParams, SearchLogsParams} from './contract.ts'
import {attributesFlat, operationPage, pageOf, phrase, pickOperations, traceRow} from './results.ts'

import {LOG_LEVELS, Log, LogCursor, SourceLog, Span, appName, sideOf} from '#telemetry/contract.ts'
import type {ServiceName, SourceLogQuery} from '#telemetry/contract.ts'
import {paceOf, slotWake} from '#telemetry/live.ts'
import {finite} from '#telemetry/numbers.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {diagnosticText, logLevelOf} from '#telemetry/shared.ts'

export class Search extends Context.Service<Search>()('@deslop/scope/search/server/Search', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		const traceJoins = sql`${telemetry.fragments.traceFrom} LEFT JOIN spans AS broken ON broken.trace = traces.id AND broken.span = traces.broken`

		const listServices = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct(Struct.pick(Span.fields, ['service'])),
			execute: () => sql`
				SELECT DISTINCT service FROM resources
				WHERE EXISTS (SELECT 1 FROM spans WHERE resource = resources.id)
				OR EXISTS (SELECT 1 FROM logs WHERE resource = resources.id)
			`
		})
		// One page of traces, newest or slowest first, after the cursor's row; one more than asked tells whether a next page exists. Its text matches a span's name, attributes or error, or one of its logs, never its ids or times.
		const pageTraces = SqlSchema.findAll({
			Request: TraceQuery,
			Result: FoundTrace,
			execute: query => {
				const after = Option.match(Option.fromNullOr(query.cursor), {
					onNone: () => sql`1=1`,
					onSome: cursor =>
						query.slowest
							? sql`(traces.duration, traces.traceId) < (${cursor.duration}, unhex(${cursor.id}))`
							: sql`(traces.start, traces.traceId) < (${cursor.start}, unhex(${cursor.id}))`
				})
				return sql`
					SELECT
						lower(hex(traces.traceId)) AS id, traces.start, traces.duration, root.service, root.runtime, traces.name,
						broken.name AS broken, broken.error, broken.exception, traces.spans,
						(
							SELECT relay.attributes FROM spans AS relay
							WHERE relay.trace = traces.id AND relay.name = 'Gateway.call' LIMIT 1
						) AS relay
					${traceJoins}
					WHERE ${sql.and([
						sql`NOT traces.waits`,
						finite(sql, sql`traces.start`),
						finite(sql, sql`traces.duration`),
						sql`traces.start >= ${query.cutoff}`,
						...Array.getSomes([
							Option.map(Option.fromNullOr(query.services), services => sql`root.service IN ${sql.in(services)}`),
							Option.map(Option.fromNullOr(query.operation), name => sql`traces.name = ${name}`),
							Option.map(
								Option.fromNullOr(query.span),
								name =>
									sql`EXISTS (SELECT 1 FROM spans AS named WHERE named.trace = traces.id AND named.name = ${name})`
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
					])} AND ${after}
					ORDER BY ${query.slowest ? sql`traces.duration DESC` : sql`traces.start DESC`}, traces.traceId DESC
					LIMIT ${Number.increment(query.limit)}
				`
			}
		})
		const pageLogs = SqlSchema.findAll({
			Request: LogQuery,
			Result: Log,
			execute: query => {
				const after = Option.match(Option.fromNullOr(query.cursor), {
					onNone: () => sql`1=1`,
					onSome: cursor => sql`(logs.time < ${cursor.time} OR (logs.time = ${cursor.time} AND logs.id > ${cursor.id}))`
				})
				return sql`
					SELECT ${telemetry.fragments.logColumns} ${telemetry.fragments.logFrom}
					WHERE ${sql.and([
						sql`logs.time >= ${query.cutoff}`,
						finite(sql, sql`logs.time`),
						...Array.getSomes([
							Option.map(Option.fromNullOr(query.services), services => sql`resources.service IN ${sql.in(services)}`),
							Option.map(Option.fromNullOr(query.traceId), traceId => sql`traces.traceId = unhex(${traceId})`),
							Option.map(
								Option.fromNullOr(query.text),
								text => sql`logs.id IN (SELECT rowid FROM log_search WHERE log_search MATCH ${phrase(text)})`
							),
							Option.map(Option.fromNullOr(query.minimum), minimum => sql`logs.severity >= ${minimum}`)
						])
					])} AND ${after}
					ORDER BY logs.time DESC, logs.id
					LIMIT ${Number.increment(query.limit)}
				`
			}
		})
		function serviceFilter(services: Option.Option<readonly string[]>) {
			return Option.match(services, {
				onNone: () => sql`1=1`,
				onSome: names => sql`resources.service IN ${sql.in(names)}`
			})
		}

		// The spans of one name that measure work: a stream, a machine's timer and an unrouted request are kinds of their own.
		const readLatency = SqlSchema.findOne({
			Request: LatencyQuery,
			Result: LatencyAnswer,
			execute: query => sql`
				SELECT count(*) AS count, coalesce(sum(sample.status = 1), 0) AS failedSpans,
					coalesce(max(sample.duration), 0) AS maxMs, ${telemetry.fragments.percentiles}
				FROM spans AS sample JOIN resources ON resources.id = sample.resource
				WHERE sample.kind = 0 AND sample.duration IS NOT NULL AND ${finite(sql, sql`sample.duration`)} AND sample.name = ${query.name} AND sample.start >= ${query.cutoff}
				AND ${serviceFilter(Option.fromNullOr(query.services))}
			`
		})

		// Some of the retained service names matching an app, or None to leave the caller's service filter unrestricted.
		const servicesOf = Effect.fnUntraced(function* (app: Option.Option<AppName>) {
			if (Option.isNone(app)) return Option.none<readonly ServiceName[]>()
			return Option.some(
				pipe(
					yield* listServices(),
					Array.map(Struct.get('service')),
					Array.filter(service => Option.contains(app, appName(service)))
				)
			)
		})

		const sourceLogs = SqlSchema.findAll({
			Request: Schema.Struct({
				cutoff: LatencyQuery.fields.cutoff,
				services: Schema.OptionFromNullOr(Schema.Array(Span.fields.service))
			}),
			Result: Schema.Struct({...Struct.omit(SourceLog.fields, ['level']), severity: Schema.Int}),
			execute: query => sql`
				SELECT logs.id, logs.message, logs.severity, logs.time, resources.service,
					nullif(lower(hex(traces.traceId)), '') AS trace, nullif(lower(hex(named.span)), '') AS span
				${telemetry.fragments.logFrom}
				LEFT JOIN spans AS named ON named.trace = logs.trace AND named.span = logs.span
				WHERE logs.severity >= ${LOG_LEVELS.error} AND logs.time >= ${query.cutoff} AND ${finite(sql, sql`logs.time`)}
				AND ${serviceFilter(Option.fromNullOr(query.services))}
				ORDER BY logs.time DESC, logs.id DESC LIMIT 5
			`
		})

		return {
			findTraces: Effect.fn('Search.findTraces')(function* (input: FindTracesParams) {
				const cutoff = DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.since])
				const services = yield* servicesOf(input.app)
				const page = pageOf(
					yield* pageTraces({
						cursor: input.cursor,
						cutoff,
						errors: input.errors,
						limit: input.limit,
						operation: input.operation,
						services,
						slowest: input.sort === 'slowest',
						span: input.span,
						text: Option.map(input.text, String.toLowerCase)
					}),
					input.limit
				)
				return TracesAnswer.make({
					nextCursor: Option.map(page.last, TraceCursor.after),
					traces: Array.map(page.items, traceRow)
				})
			}, asTelemetryError),
			listOperations: Effect.fn('Search.listOperations')(function* (input: ListOperationsParams) {
				return operationPage(yield* telemetry.readOperations(input.since, pickOperations(input)))
			}, asTelemetryError),
			// Aggregate completed action spans; return their count, failures and durations rounded to tenths of a millisecond.
			measureLatency: Effect.fn('Search.measureLatency')(function* (input: MeasureLatencyParams) {
				const cutoff = DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.since])
				const services = yield* servicesOf(input.app)
				const measured = yield* readLatency({cutoff, name: input.name, services})
				return LatencyAnswer.make({
					...Struct.pick(measured, ['count', 'failedSpans']),
					...pipe(
						measured,
						Struct.pick(['maxMs', 'p50Ms', 'p95Ms']),
						Record.map(duration => duration.pipe(Duration.toMillis, Number.round(1), Duration.millis))
					)
				})
			}, asTelemetryError),
			searchLogs: Effect.fn('Search.searchLogs')(function* (input: SearchLogsParams) {
				const cutoff = DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.since])
				const services = yield* servicesOf(input.app)
				const page = pageOf(
					yield* pageLogs({
						cursor: input.cursor,
						cutoff,
						limit: input.limit,
						minimum: Option.map(input.level, level => LOG_LEVELS[level]),
						services,
						text: Option.map(input.text, String.toLowerCase),
						traceId: input.trace
					}),
					input.limit
				)
				return LogsAnswer.make({
					logs: Array.map(page.items, log => {
						const message = diagnosticText(log.message)
						return LogRow.make({
							app: appName(log.service),
							at: log.time,
							attrs: attributesFlat(log.attributes, '', {failedSpan: false}),
							id: log.id,
							level: logLevelOf(log.severity),
							message,
							side: sideOf(log.service, log.runtime),
							span: log.spanId,
							trace: log.traceId
						})
					}),
					nextCursor: Option.map(page.last, LogCursor.after)
				})
			}, asTelemetryError),
			sourceLogs: (input: SourceLogQuery) =>
				sql.reactive(['traces'], Effect.void).pipe(
					Stream.merge(slotWake(input.range)),
					liveRead(
						Effect.gen(function* () {
							const services = yield* servicesOf(input.app)
							if (Option.exists(services, Array.isReadonlyArrayEmpty)) return []
							const cutoff = DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.range])
							return Array.map(yield* sourceLogs({cutoff, services}), row =>
								SourceLog.make({...Struct.omit(row, ['severity']), level: logLevelOf(row.severity)})
							)
						}).pipe(asTelemetryError),
						paceOf(input.range)
					),
					Stream.changesWith(Schema.toEquivalence(Schema.Array(SourceLog)))
				)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
