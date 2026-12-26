import {Effect} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {
	FindTracesParams,
	LatencyAnswer,
	ListRoutesParams,
	LogsAnswer,
	MeasureLatencyParams,
	RoutesAnswer,
	SearchLogsParams,
	TracesAnswer
} from './contract.ts'
import {Search} from './server.ts'

import {TelemetryError} from '#telemetry/contract.ts'

const searchTraces = Tool.make('search_traces', {
	description:
		'Find requests or actions and their root version by app, route, span or phrase, newest or slowest first. A failed request does not prove downtime; subscriptions held open are only in list_operations with streams. The text of database statements, which show_trace gives as db.query.text, is not searched. Continue with nextOffset and the same filters, or show_trace(id) for a selected trace; a run that comes or goes between two pages can make one repeat or be missed, which a larger limit avoids.',
	failure: TelemetryError,
	parameters: FindTracesParams,
	success: TracesAnswer
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

const listOperations = Tool.make('list_operations', {
	description:
		'Routes by the time all their runs took together (totalMs), the most first, with runs, latency, the newest failure and 7-day usualMs baseline when reliable; failedTraces counts runs with any failed span, even one the route handled, and denied sign-ins are not failures. Use a failure or slowest trace id with show_trace, or continue with nextOffset; the list is live, so a route that grew between two pages can be missed.',
	failure: TelemetryError,
	parameters: ListRoutesParams,
	success: RoutesAnswer
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

const searchLogs = Tool.make('search_logs', {
	description:
		'Find logs by app, severity, trace or one contiguous phrase (only the last word can be a prefix; try one word if unsure), newest first, with ids for show_trace. Continue with nextOffset and the same filters; a line that comes or goes between two pages can make one repeat or be missed, which a larger limit avoids.',
	failure: TelemetryError,
	parameters: SearchLogsParams,
	success: LogsAnswer
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const searchTools = Toolkit.make(
	listOperations,
	searchTraces,
	searchLogs,
	Tool.make('measure_latency', {
		description:
			'Measure count, failedSpans, outcomes and p50/p95/max milliseconds for an exact span name in one rolling window; failedSpans counts only spans of this name that failed themselves, unlike list_operations failedTraces; save this result before a change to compare later. Zero samples is no evidence of success; search_traces locates individual requests.',
		failure: TelemetryError,
		parameters: MeasureLatencyParams,
		success: LatencyAnswer
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

export const searchToolHandlers = searchTools.toLayer(
	Effect.gen(function* () {
		const search = yield* Search
		return searchTools.of({
			list_operations: search.listRoutes,
			measure_latency: search.measureLatency,
			search_logs: search.searchLogs,
			search_traces: search.findTraces
		})
	})
)
