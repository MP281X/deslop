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
	pipe
} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {FoundDiagnostic, FoundTrace, LatencyAnswer, LatencyQuery, LogQuery, TraceQuery} from './contract.ts'
import type {
	DiagnosticSection,
	FindTracesParams,
	ListOperationsParams,
	LogsAnswer,
	MeasureLatencyParams,
	ReadTraceParams,
	SearchLogsParams,
	TracesAnswer
} from './contract.ts'
import {
	LEVELS,
	attributesFlat,
	levelOf,
	operationPage,
	pageOf,
	phrase,
	pickOperations,
	spanPage,
	traceRow
} from './results.ts'

import {SourceLog, Log, Span, TelemetryError, TraceId, appName, sideOf} from '#telemetry/contract.ts'
import type {AppName, LogCursor, ServiceName, SpanLocator, SourceLogQuery} from '#telemetry/contract.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'

// An absent locator is a successful storage read, not a storage error.
function requireLocatedSpan<A, E, R>(read: Effect.Effect<Option.Option<A>, E, R>) {
	return Effect.flatMap(
		read,
		Option.match({
			onNone: () =>
				TelemetryError.make({
					cause: Option.none(),
					message: 'This span is not in this trace; choose a locator from its spans.'
				}),
			onSome: Effect.succeed
		})
	)
}

export class Search extends Context.Service<Search>()('@deslop/scope/search/server/Search', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const telemetry = yield* Telemetry
		const traceJoins = sql`${telemetry.fragments.traceFrom} LEFT JOIN spans AS broken ON broken.trace = traces.id AND broken.span = traces.broken`

		// The traces a query selects; its text matches a span's name, attributes or error, or one of its logs, never its ids or times.

		const listServices = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct(Struct.pick(Span.fields, ['service'])),
			execute: () => sql`
				SELECT DISTINCT service FROM resources
				WHERE EXISTS (SELECT 1 FROM spans WHERE resource = resources.id)
				OR EXISTS (SELECT 1 FROM logs WHERE resource = resources.id)
			`
		})
		// One page of traces, newest or slowest first, after the cursor's row; one more than asked tells whether a next page exists.
		const pageTraces = SqlSchema.findAll({
			Request: TraceQuery,
			Result: FoundTrace,
			execute: query => {
				const after = Option.match(Option.fromNullOr(query.cursor), {
					onNone: () => sql`1=1`,
					onSome: cursor =>
						query.slowest
							? sql`(traces.duration < ${cursor.duration}
								OR (traces.duration = ${cursor.duration} AND traces.traceId < unhex(${cursor.id})))`
							: sql`(traces.start < ${cursor.start}
								OR (traces.start = ${cursor.start} AND traces.traceId < unhex(${cursor.id})))`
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
							UNION
							SELECT logs.trace FROM log_search JOIN logs ON logs.id = log_search.rowid
							WHERE log_search MATCH ${phrase(text)}
						)`
							),
							Option.liftPredicate(sql`traces.broken IS NOT NULL`, () => query.errors)
						])
					])} AND ${after}
					ORDER BY ${query.slowest ? sql`traces.duration DESC` : sql`traces.start DESC`}, traces.traceId DESC
					LIMIT ${query.limit + 1}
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
					LIMIT ${query.limit + 1}
				`
			}
		})
		// The spans of one name that measure work: a stream, a machine's timer and an unrouted request are kinds of their own.
		const readLatency = SqlSchema.findOne({
			Request: LatencyQuery,
			Result: LatencyAnswer,
			execute: query => sql`
				SELECT count(*) AS count, coalesce(sum(sample.status = 1), 0) AS failedSpans,
					coalesce(max(sample.duration), 0) AS maxMs, ${telemetry.fragments.percentiles}
				FROM spans AS sample JOIN resources ON resources.id = sample.resource
				WHERE sample.kind = 0 AND sample.duration IS NOT NULL AND sample.name = ${query.name} AND sample.start >= ${query.cutoff}
				AND ${Option.match(Option.fromNullOr(query.services), {
					onNone: () => sql`1=1`,
					onSome: services => sql`resources.service IN ${sql.in(services)}`
				})}
			`
		})

		// Some of the retained service names matching an app, or None to leave the caller's service filter unrestricted.
		const servicesOf = Effect.fnUntraced(function* (app: Option.Option<AppName>) {
			if (Option.isNone(app)) return Option.none<readonly ServiceName[]>()
			return Option.some(
				pipe(
					yield* listServices(),
					Array.map(row => row.service),
					Array.filter(service => Option.contains(app, appName(service)))
				)
			)
		})

		const sourceLogs = SqlSchema.findAll({
			Request: Schema.Struct({
				cutoff: LatencyQuery.fields.cutoff,
				services: Schema.OptionFromNullOr(Schema.Array(Span.fields.service)),
				text: Schema.String
			}),
			Result: Schema.Struct({...Struct.omit(SourceLog.fields, ['level']), severity: Schema.Int}),
			execute: query => sql`
				SELECT logs.id, logs.message, logs.severity, logs.time, traces.name AS operation,
					nullif(lower(hex(traces.traceId)), '') AS trace, nullif(lower(hex(named.span)), '') AS span, named.name AS spanName
				${telemetry.fragments.logFrom}
				LEFT JOIN spans AS named ON named.trace = logs.trace AND named.span = logs.span
				WHERE ${sql.and([
					...Array.getSomes([
						Option.map(Option.fromNullOr(query.services), services => sql`resources.service IN ${sql.in(services)}`)
					]),
					sql`logs.time >= ${query.cutoff}`,
					sql`logs.id IN (SELECT rowid FROM log_search WHERE log_search MATCH ${`message : ${phrase(query.text)}`})`
				])}
				ORDER BY logs.time DESC, logs.id LIMIT 50
			`
		})

		return {
			findTraces: Effect.fn('Search.findTraces')(function* (input: FindTracesParams) {
				const page = pageOf(
					yield* pageTraces({
						cursor: input.cursor,
						cutoff: DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.since]),
						errors: input.errors,
						limit: input.limit,
						operation: input.operation,
						services: yield* servicesOf(input.app),
						slowest: input.sort === 'slowest',
						span: input.span,
						text: Option.map(input.text, String.toLowerCase)
					} satisfies TraceQuery),
					input.limit
				)
				return {
					nextCursor: Option.map(page.last, Struct.pick(['duration', 'id', 'start'])),
					traces: Array.map(page.items, traceRow)
				} satisfies TracesAnswer
			}, asTelemetryError),
			listOperations: Effect.fn('Search.listOperations')(function* (input: ListOperationsParams) {
				const page = yield* telemetry.readOverview(
					input.since,
					yield* servicesOf(input.app),
					input.operation,
					pickOperations(input)
				)
				return operationPage(page.overview, page.last)
			}, asTelemetryError),
			// Aggregate completed action spans; return their count, failures and durations rounded to tenths of a millisecond.
			measureLatency: Effect.fn('Search.measureLatency')(function* (input: MeasureLatencyParams) {
				const measured = yield* readLatency({
					cutoff: DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.since]),
					name: input.name,
					services: yield* servicesOf(input.app)
				})
				return {
					...measured,
					...pipe(
						measured,
						Struct.pick(['maxMs', 'p50Ms', 'p95Ms']),
						Record.map(duration => Duration.millis(Number.round(Duration.toMillis(duration), 1)))
					)
				}
			}, asTelemetryError),
			readDiagnostic: Effect.fn('Search.readDiagnostic')(
				function* (input: {
					cursor: Option.Option<LogCursor>
					id: TraceId
					logLimit: number
					section: DiagnosticSection
					span: Option.Option<SpanLocator>
				}) {
					const result = yield* telemetry.readDiagnosticSummary(input.id)
					const metadata = {
						at: result.at,
						failure: result.failure,
						id: result.id,
						ms: Duration.millis(Number.round(Duration.toMillis(result.durationMs), 1)),
						omitted: Option.liftPredicate(result.spans - 1, count => Option.isSome(input.span) && count > 0)
					}
					if (input.section === 'attributes') {
						return Option.map(
							yield* Option.match(input.span, {
								onNone: () =>
									TelemetryError.make({
										cause: Option.none(),
										message: 'section=attributes requires span; choose a locator from read_trace.'
									}),
								onSome: span => telemetry.readAttributes(result.ids, span)
							}),
							row =>
								FoundDiagnostic.cases.Attributes.make({
									...metadata,
									attrs: attributesFlat(row.attributes, row.name, {failedSpan: row.failed})
								})
						)
					}
					if (
						!(yield* Option.match(input.span, {
							onNone: () => Effect.succeed(true),
							onSome: span => telemetry.hasSpan(result.ids, span)
						}))
					) {
						return Option.none()
					}
					return Option.some<FoundDiagnostic>(
						FoundDiagnostic.cases.Logs.make({
							...metadata,
							page: yield* telemetry.readLogs(result.ids, input.span, input.cursor, input.logLimit, {orphans: false})
						})
					)
				},
				asTelemetryError,
				requireLocatedSpan
			),
			readSpans: Effect.fn('Search.readSpans')(
				function* (input: ReadTraceParams, offset: number, span: Option.Option<SpanLocator>) {
					return Option.liftPredicate(
						spanPage((yield* telemetry.readTimeline(input.id)).tree, input.limit, offset, span),
						value => Option.isNone(span) || Array.isReadonlyArrayNonEmpty(value.spans)
					)
				},
				asTelemetryError,
				requireLocatedSpan
			),
			searchLogs: Effect.fn('Search.searchLogs')(function* (input: SearchLogsParams) {
				const page = pageOf(
					yield* pageLogs({
						cursor: input.cursor,
						cutoff: DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.since]),
						limit: input.limit,
						minimum: Option.map(input.level, level => LEVELS[level]),
						services: yield* servicesOf(input.app),
						text: Option.map(input.text, String.toLowerCase),
						traceId: Option.map(input.trace, id => TraceId.make(String.toLowerCase(id)))
					} satisfies LogQuery),
					input.limit
				)
				return {
					logs: Array.map(page.items, log => {
						const attrs = attributesFlat(log.attributes, '', {failedSpan: false})
						const side = sideOf(log.service, log.runtime)
						return {
							app: appName(log.service),
							at: log.time,
							attrs,
							id: log.id,
							level: levelOf(log.severity),
							message: log.message,
							side,
							span: log.spanId,
							trace: log.traceId
						}
					}),
					nextCursor: Option.map(page.last, Struct.pick(['id', 'time']))
				} satisfies LogsAnswer
			}, asTelemetryError),
			sourceLogs: Effect.fn('Search.sourceLogs')(function* (input: SourceLogQuery) {
				const services = yield* servicesOf(input.app)
				if (Option.exists(services, Array.isReadonlyArrayEmpty)) return []
				return Array.map(
					yield* sourceLogs({
						cutoff: DateTime.subtractDuration(yield* DateTime.now, TIME_FRAME_DURATIONS[input.range]),
						services,
						text: input.text
					}),
					row => ({...row, level: levelOf(row.severity)})
				)
			}, asTelemetryError)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
