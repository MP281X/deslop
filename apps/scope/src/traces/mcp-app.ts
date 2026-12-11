import {Array, DateTime, Duration, Effect, Function, Number, Option, Order, Record, Schema, String, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appOnly, appView, layerMcpApp} from '@deslop/runtime/server/mcp-app'

import {WATERFALL_HTML} from './waterfall-html.ts'

import {CompactLog, ToolAttributes} from '#search/contract.ts'
import {attributesFlat, compactLog} from '#search/results.ts'
import {
	AppName,
	Side,
	SpanId,
	TelemetryError,
	TraceId,
	appName,
	locatorOf,
	sideOf,
	spanKey
} from '#telemetry/contract.ts'
import type {DiagnosticLog, TraceSpan, TraceTree, SpanLocator} from '#telemetry/contract.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {diagnosis} from '#telemetry/shared.ts'

const WATERFALL = 'ui://scope/trace-waterfall'
// The failing span's own lines the model reads; the page shows every span's.
const FAILURE_LOGS = 10
const SPAN_LOGS = 50

type TraceInput = typeof TraceInput.Type
const TraceInput = Schema.Struct({
	id: Schema.annotateEncoded<typeof TraceId>({
		description: 'The full 32-hex trace id from list_operations, search_traces or search_logs.'
	})(TraceId)
})

type SpanVerdict = typeof SpanVerdict.Type
const SpanVerdict = Schema.Struct({app: AppName, ms: Schema.Finite, name: Schema.String, spanId: SpanId})

type TraceVerdict = typeof TraceVerdict.Type
const TraceVerdict = Schema.Struct({
	failure: Schema.OptionFromOptionalKey(
		Schema.Struct({...SpanVerdict.fields, error: Schema.String, logs: Schema.Array(Schema.String)})
	),
	id: TraceId,
	ms: Schema.Finite,
	slowest: Schema.Array(SpanVerdict),
	spans: Schema.Int
})

type Waterfall = typeof Waterfall.Type
const Waterfall = Schema.Struct({
	id: TraceId,
	ms: Schema.Finite,
	spans: Schema.Array(
		Schema.Struct({
			app: AppName,
			at: Schema.Finite,
			depth: Schema.Int,
			error: Schema.OptionFromOptionalKey(Schema.String),
			failed: Schema.Boolean,
			ms: Schema.Finite,
			name: Schema.String,
			side: Schema.OptionFromOptionalKey(Side),
			spanId: SpanId
		})
	),
	start: Schema.String
})

export const traceAppTools = Toolkit.make(
	Tool.make('show_trace', {
		description:
			"Read a trace: its duration, span count, the failing span with its error and log lines, and the 3 slowest spans; the user sees every span inline as a waterfall. When the user points at spans there, you're told which ones with their logs; trace_span reads one span whole.",
		failure: TelemetryError,
		parameters: TraceInput,
		success: TraceVerdict
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(WATERFALL)),
	Tool.make('trace_waterfall', {
		description: 'Every span of a trace, for the waterfall page.',
		failure: TelemetryError,
		parameters: TraceInput,
		success: Waterfall
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(WATERFALL)),
	Tool.make('trace_span', {
		description: `One span of a trace, by a spanId from show_trace: its attributes and its first ${SPAN_LOGS} log lines; more says it has further lines, which search_logs reads by trace.`,
		failure: TelemetryError,
		parameters: Schema.Struct({...TraceInput.fields, spanId: SpanId}),
		success: Schema.Struct({attributes: ToolAttributes, logs: Schema.Array(CompactLog), more: Schema.Boolean})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

// Sub-millisecond spans keep two decimals so they never read as 0 ms.
function rounded(duration: Duration.Duration) {
	const ms = Duration.toMillis(duration)
	return Number.round(ms, ms < 1 ? 2 : 1)
}

function verdictSpan(span: TraceSpan) {
	return {
		app: appName(span.service),
		ms: rounded(span.durationMs),
		name: span.name,
		spanId: span.spanId
	} satisfies SpanVerdict
}

// What the model keeps: the failure with its own lines and where the time went, while the page draws every span.
export function verdictOf(tree: TraceTree, failureLogs: readonly DiagnosticLog[]) {
	const spans = Record.fromIterableBy(tree.spans, spanKey)
	return {
		failure: pipe(
			tree.failure,
			Option.flatMap(locator => Record.get(spans, spanKey(locator))),
			Option.map(span => ({
				...verdictSpan(span),
				error: Option.getOrElse(diagnosis(span), Function.constant('Failed without a message')),
				logs: Array.map(failureLogs, log => String.slice(log.message, 0, 300))
			}))
		),
		id: tree.id,
		ms: rounded(tree.durationMs),
		slowest: pipe(
			tree.spans,
			Array.filter(span => span.depth > 0),
			Array.sort(Order.mapInput(Order.flip(Duration.Order), (span: TraceSpan) => span.durationMs)),
			Array.take(3),
			Array.map(verdictSpan)
		),
		spans: tree.spans.length
	} satisfies TraceVerdict
}

export function waterfallOf(tree: TraceTree) {
	return {
		id: tree.id,
		ms: rounded(tree.durationMs),
		spans: Array.map(tree.spans, span => ({
			app: appName(span.service),
			at: rounded(span.offsetMs),
			depth: span.depth,
			error: Option.filter(diagnosis(span), () => span.status === 'failed'),
			failed: span.status === 'failed',
			ms: rounded(span.durationMs),
			name: span.name,
			side: sideOf(span.service, span.runtime),
			spanId: span.spanId
		})),
		start: DateTime.formatIso(tree.start)
	} satisfies Waterfall
}

export const traceAppHandlers = traceAppTools.toLayer(
	Effect.gen(function* () {
		const telemetry = yield* Telemetry
		function logsOf(ids: readonly TraceId[], span: SpanLocator, limit: number) {
			return telemetry.readLogs(ids, Option.some(span), Option.none(), limit, {orphans: false})
		}
		return traceAppTools.of({
			show_trace: Effect.fnUntraced(function* (input) {
				const read = yield* telemetry.readTimeline(input.id)
				const logs = yield* Option.match(read.tree.failure, {
					onNone: () => Effect.succeed(Array.empty<DiagnosticLog>()),
					onSome: span => Effect.map(logsOf(read.ids, span, FAILURE_LOGS), page => page.logs)
				})
				return verdictOf(read.tree, logs)
			}, asTelemetryError),
			trace_span: Effect.fnUntraced(function* (input) {
				const read = yield* telemetry.readTimeline(input.id)
				const found = Array.findFirst(read.tree.spans, span => span.spanId === input.spanId)
				if (Option.isNone(found)) {
					return yield* TelemetryError.make({
						cause: Option.none(),
						message: `Trace ${input.id} has no span ${input.spanId}; take one from show_trace.`
					})
				}
				const span = locatorOf(found.value)
				const row = yield* telemetry.readAttributes(read.ids, span)
				// The timeline still listed it, so a missing row means retention removed it in between.
				if (Option.isNone(row)) {
					return yield* TelemetryError.make({
						cause: Option.none(),
						message: `Span ${input.spanId} is no longer kept; show_trace the trace again.`
					})
				}
				const page = yield* logsOf(read.ids, span, SPAN_LOGS)
				return {
					attributes: Option.getOrElse(
						attributesFlat(row.value.attributes, row.value.name, {failedSpan: row.value.failed}),
						() => ({})
					),
					logs: Array.map(page.logs, compactLog),
					more: Option.isSome(page.next)
				}
			}, asTelemetryError),
			trace_waterfall: Effect.fnUntraced(function* (input: TraceInput) {
				return waterfallOf((yield* telemetry.readTimeline(input.id)).tree)
			}, asTelemetryError)
		})
	})
)

export const traceAppResource = layerMcpApp({document: WATERFALL_HTML, name: 'Trace waterfall', uri: WATERFALL})
