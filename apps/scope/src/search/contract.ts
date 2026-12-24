import {Array, Effect, Schema, Struct, pipe} from 'effect'

import {Range} from '@deslop/components/range'
import {AppName} from '@deslop/runtime/shared/activity'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Log,
	LogCursor,
	LogId,
	LogLevel,
	OperationState,
	Release,
	Side,
	Span,
	SpanId,
	SpanLocator,
	Trace,
	traceDetailFields,
	TraceId
} from '#telemetry/contract.ts'

// A trace as search_traces answers it, with its span count.
export class FoundTrace extends Schema.Class<FoundTrace, {readonly brand: unique symbol}>('scope/FoundTrace')({
	...Struct.pick(Trace.fields, ['duration', 'id', 'name', 'runtime', 'service', 'start']),
	...traceDetailFields,
	spans: Schema.Int
}) {}

export type LatencyQuery = typeof LatencyQuery.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- SQL parameters built from tool input; encoding validates them once, a class would check them twice.
export const LatencyQuery = Schema.Struct({
	cutoff: DateTimeUtcFromFiniteMillis,
	name: Span.fields.name,
	// The services of the app asked for; none for every app.
	services: Schema.OptionFromNullOr(Schema.Array(Span.fields.service))
})

export type ATTRIBUTE_VALUE = typeof ATTRIBUTE_VALUE.Type
export const ATTRIBUTE_VALUE = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])

export type ToolAttributes = typeof ToolAttributes.Type
// The tools' attributes: primitive values only, without what only repeats the row.
export const ToolAttributes = Schema.Record(Schema.String, ATTRIBUTE_VALUE)

export class CompactLog extends Schema.Class<CompactLog, {readonly brand: unique symbol}>('scope/CompactLog')({
	at: Schema.DateTimeUtcFromString.annotate({description: 'ISO-8601 log timestamp.'}),
	level: LogLevel,
	message: Schema.String,
	span: Schema.OptionFromOptionalKey(SpanLocator)
}) {}

export type AppFilter = typeof AppFilter.Type
// The tools' inputs: every field optional except where a tool cannot answer without it.
export const AppFilter = Schema.annotateEncoded<typeof AppName>({
	description: 'App name as list_operations shows it, such as "trips"; omit for every app.'
})(AppName)

export type Since = typeof Since.Type
export const Since = pipe(
	Range,
	Schema.withDecodingDefaultTypeKey(Effect.succeed('1h' as const)),
	Schema.annotateEncoded({description: `Time window: ${Array.join(Range.literals, ', ')}; default '1h'.`})
)

// The last row's place in list_operations' order: the most time first, then app, name and side.
export class RouteCursor extends Schema.Class<RouteCursor, {readonly brand: unique symbol}>('scope/RouteCursor')({
	app: AppName,
	name: Schema.String,
	side: Schema.String,
	totalMs: DurationFromFiniteMillis
}) {}

export class ListRoutesParams extends Schema.Class<ListRoutesParams, {readonly brand: unique symbol}>(
	'scope/ListRoutesParams'
)({
	app: Schema.OptionFromOptionalKey(AppFilter),
	cursor: Schema.OptionFromOptionalKey(RouteCursor),
	limit: pipe(
		Schema.Int.check(Schema.isBetween({maximum: 100, minimum: 1})),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(30))
	),
	release: pipe(
		Release,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({
			description: "Only runs of each app's 'current' or 'previous' release, to compare the two; omit for both."
		})
	),
	route: Schema.OptionFromOptionalKey(Schema.String),
	since: Since,
	streams: pipe(
		Schema.Boolean,
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false)),
		Schema.annotateEncoded({
			description: 'Subscriptions a client held open, whose latency is how long, instead of runs; default false.'
		})
	)
}) {}

// Where the next page of search_traces starts: after this trace in the page's order.
export class TraceCursor extends Schema.Class<TraceCursor, {readonly brand: unique symbol}>('scope/TraceCursor')(
	Struct.pick(Trace.fields, ['duration', 'id', 'start'])
) {
	// The cursor after the last trace of a page.
	static readonly after = (trace: FoundTrace) =>
		TraceCursor.make({duration: trace.duration, id: trace.id, start: trace.start})
}

// One page of search_traces as the database answers it.
export type TraceQuery = typeof TraceQuery.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- SQL parameters built from tool input; encoding validates them once, a class would check them twice.
export const TraceQuery = Schema.Struct({
	...Struct.pick(LatencyQuery.fields, ['cutoff', 'services']),
	cursor: Schema.OptionFromNullOr(TraceCursor),
	errors: Schema.Boolean,
	limit: Schema.Int,
	route: Schema.OptionFromNullOr(Span.fields.name),
	slowest: Schema.Boolean,
	span: Schema.OptionFromNullOr(Span.fields.name),
	text: Schema.OptionFromNullOr(Schema.String)
})

export class FindTracesParams extends Schema.Class<FindTracesParams, {readonly brand: unique symbol}>(
	'scope/FindTracesParams'
)({
	app: Schema.OptionFromOptionalKey(AppFilter),
	cursor: Schema.OptionFromOptionalKey(TraceCursor),
	errors: pipe(
		Schema.Boolean,
		Schema.withDecodingDefaultTypeKey(Effect.succeed(false)),
		Schema.annotateEncoded({description: 'Only traces with a failed span; denied sign-ins are not failures.'})
	),
	limit: pipe(
		Schema.Int,
		Schema.check(Schema.isBetween({maximum: 50, minimum: 1})),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(10)),
		Schema.annotateEncoded({description: 'Rows to return, 1 to 50; default 10.'})
	),
	route: pipe(
		Schema.String,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({description: 'Route name, exactly as list_operations shows it.'})
	),
	since: Since,
	sort: pipe(
		Schema.Literals(['recent', 'slowest']),
		Schema.withDecodingDefaultTypeKey(Effect.succeed('recent' as const)),
		Schema.annotateEncoded({description: "'recent' newest first, 'slowest' longest first; default 'recent'."})
	),
	span: pipe(
		Schema.String,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({description: 'Only traces holding a span with this exact name.'})
	),
	text: pipe(
		Schema.String,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({description: 'Case-insensitive text in span names, attributes, errors or log lines.'})
	)
}) {}

// One page of search_logs as the database answers it.
export type LogQuery = typeof LogQuery.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- SQL parameters built from tool input; encoding validates them once, a class would check them twice.
export const LogQuery = Schema.Struct({
	...Struct.pick(LatencyQuery.fields, ['cutoff', 'services']),
	cursor: Schema.OptionFromNullOr(LogCursor),
	limit: Schema.Int,
	minimum: Schema.OptionFromNullOr(Log.fields.severity),
	text: Schema.OptionFromNullOr(Schema.String),
	traceId: Schema.OptionFromNullOr(TraceId)
})

export class SearchLogsParams extends Schema.Class<SearchLogsParams, {readonly brand: unique symbol}>(
	'scope/SearchLogsParams'
)({
	app: Schema.OptionFromOptionalKey(AppFilter),
	cursor: Schema.OptionFromOptionalKey(LogCursor),
	level: pipe(
		LogLevel,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({description: 'Minimum severity; omit for every level.'})
	),
	limit: pipe(
		Schema.Int,
		Schema.check(Schema.isBetween({maximum: 100, minimum: 1})),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(20)),
		Schema.annotateEncoded({description: 'Rows to return, 1 to 100; default 20.'})
	),
	since: Since,
	text: pipe(
		Schema.String,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({description: 'Case-insensitive text in the message or its attributes.'})
	),
	trace: pipe(
		TraceId,
		Schema.OptionFromOptionalKey,
		Schema.annotateEncoded({description: 'Only logs correlated with this 32-hex trace id.'})
	)
}) {}

export class MeasureLatencyParams extends Schema.Class<MeasureLatencyParams, {readonly brand: unique symbol}>(
	'scope/MeasureLatencyParams'
)({
	app: Schema.OptionFromOptionalKey(AppFilter),
	name: Schema.annotateEncoded<Schema.NonEmptyString>({
		description: 'Exact span name: a route, or a step such as "Identity.caller", which checks a sign-in.'
	})(Schema.NonEmptyString),
	since: Since
}) {}

export class RouteRow extends Schema.Class<RouteRow, {readonly brand: unique symbol}>('scope/RouteRow')({
	app: AppName,
	failedTraces: Schema.OptionFromOptionalKey(
		Schema.Int.annotate({description: 'Runs whose trace holds any failed span, not only a failed root.'})
	),
	failure: Schema.OptionFromOptionalKey(
		Schema.Struct({error: Schema.OptionFromOptionalKey(Schema.String), span: Schema.String, trace: TraceId})
	),
	name: Schema.String,
	p50Ms: DurationFromFiniteMillis,
	p95Ms: DurationFromFiniteMillis,
	runs: Schema.Int,
	side: Schema.OptionFromOptionalKey(Side),
	slowest: TraceId,
	state: OperationState.annotate({
		description: 'Reliable health state in the window: failing, partial, recovered, slow, or healthy.'
	}),
	totalMs: DurationFromFiniteMillis.annotate({description: 'What all its runs took together, in ms.'}),
	usualMs: Schema.OptionFromOptionalKey(
		DurationFromFiniteMillis.annotate({
			description:
				'75th percentile duration in ms of the last 100 passing runs in the preceding seven days, omitted below five runs.'
		})
	)
}) {}

export class RoutesAnswer extends Schema.Class<RoutesAnswer, {readonly brand: unique symbol}>('scope/RoutesAnswer')({
	nextCursor: Schema.OptionFromOptionalKey(RouteCursor),
	routes: Schema.Array(RouteRow)
}) {}

export class TraceRow extends Schema.Class<TraceRow, {readonly brand: unique symbol}>('scope/TraceRow')({
	app: AppName,
	at: Schema.DateTimeUtcFromString.annotate({description: 'ISO-8601 trace start timestamp.'}),
	failure: Schema.OptionFromOptionalKey(
		Schema.String.annotate({description: 'Failing span name and error message, not a span id.'})
	),
	id: TraceId,
	ms: DurationFromFiniteMillis.annotate({description: 'Trace duration in milliseconds.'}),
	route: Schema.String,
	side: Schema.OptionFromOptionalKey(Side),
	spans: Schema.Int
}) {}

export class TracesAnswer extends Schema.Class<TracesAnswer, {readonly brand: unique symbol}>('scope/TracesAnswer')({
	nextCursor: Schema.OptionFromOptionalKey(TraceCursor),
	traces: Schema.Array(TraceRow)
}) {}

export class LogRow extends Schema.Class<LogRow, {readonly brand: unique symbol}>('scope/LogRow')({
	app: AppName,
	at: Schema.DateTimeUtcFromString,
	attrs: Schema.OptionFromOptionalKey(ToolAttributes),
	id: LogId,
	level: LogLevel,
	message: Schema.String,
	side: Schema.OptionFromOptionalKey(Side),
	span: Schema.OptionFromOptionalKey(SpanId),
	trace: Schema.OptionFromOptionalKey(TraceId)
}) {}

export class LogsAnswer extends Schema.Class<LogsAnswer, {readonly brand: unique symbol}>('scope/LogsAnswer')({
	logs: Schema.Array(LogRow),
	nextCursor: Schema.OptionFromOptionalKey(LogCursor)
}) {}

export class LatencyAnswer extends Schema.Class<LatencyAnswer, {readonly brand: unique symbol}>('scope/LatencyAnswer')({
	count: Schema.Int,
	failedSpans: Schema.Int.annotate({description: 'Samples of this span name that failed themselves.'}),
	maxMs: DurationFromFiniteMillis,
	outcomes: Schema.Record(Schema.String, Schema.Int).annotate({
		description: "How many ended each way, by their outcome attribute: 'ok' or the error."
	}),
	p50Ms: DurationFromFiniteMillis,
	p95Ms: DurationFromFiniteMillis
}) {}
