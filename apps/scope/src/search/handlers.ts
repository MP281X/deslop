import {DateTime, Effect, Function, Schema, pipe, Array, Number, Option, Record, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {TelemetryError} from '@deslop/runtime/shared/activity'

import {
	FindTracesParams,
	LatencyAnswer,
	ListRoutesParams,
	LogRow,
	LogsAnswer,
	MeasureLatencyParams,
	RoutesAnswer,
	SearchLogsParams,
	TracesAnswer
} from './contract.ts'
import {attributeWindow, sliceWhole, withinBudget} from './results.ts'
import {Search} from './server.ts'

import {logsView, routesView} from '#list/web.ts'
import {LogCursor} from '#telemetry/contract.ts'
import {LOGS, ROUTES, TRACES, tracesView} from '#traces/mcp-app.ts'
import {foundRuns} from '#traces/screen.ts'

// search_logs' bounds on one row's text and attributes, resumed with the same filters.
class SearchLogsInput extends SearchLogsParams.extend<SearchLogsInput>('scope/SearchLogsInput')({
	attribute: Schema.OptionFromOptionalKey(Schema.String),
	attributeCursor: Schema.OptionFromOptionalKey(Schema.String),
	textLimit: pipe(
		Schema.Int.check(Schema.isBetween({maximum: 8000, minimum: 1})),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(2000))
	),
	textOffset: pipe(Schema.Natural, Schema.withDecodingDefaultTypeKey(Effect.succeed(0)))
}) {}

const searchTraces = Tool.make('search_traces', {
	description:
		'Find requests or actions by app, route, span or word-prefix text, newest or slowest first. Continue with nextCursor and the same filters, or show_trace(id) for a selected trace.',
	failure: TelemetryError,
	parameters: FindTracesParams,
	// The window searched as well, which the view's line for no runs names.
	success: Schema.Struct({...TracesAnswer.fields, since: FindTracesParams.fields.since})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(TRACES))

const listOperations = Tool.make('list_operations', {
	description:
		'Routes by the time all their runs took together (totalMs), the most first, with runs, latency, state (failing, partial, recovered, slow, healthy) and 7-day usualMs baseline when reliable; failedTraces counts runs with any failed span, even one the route handled, and denied sign-ins are not failures. Scope itself keeps only its slow or failed runs, so its own counts are those. Use a failure or slowest trace id with show_trace, or continue with nextCursor; the list is live, so a route that grew between two pages can be missed.',
	failure: TelemetryError,
	parameters: ListRoutesParams,
	// The window read as well, which the view's line for no runs names.
	success: Schema.Struct({...RoutesAnswer.fields, since: ListRoutesParams.fields.since})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(ROUTES))

const searchLogs = Tool.make('search_logs', {
	description:
		'Find logs by text, app, severity or trace, newest first, including correlation ids for show_trace. Continue with nextCursor; textOffset and attributeCursor resume bounded messages and attributes with the same filters.',
	failure: TelemetryError,
	parameters: SearchLogsInput,
	success: Schema.Struct({
		...LogsAnswer.fields,
		logs: Schema.Array(
			LogRow.mapFields(fields => ({
				...fields,
				nextAttribute: Schema.OptionFromOptionalKey(Schema.String),
				nextTextOffset: Schema.OptionFromOptionalKey(Schema.Natural)
			}))
		),
		// What was searched, which the view's line for no logs names.
		since: SearchLogsParams.fields.since,
		text: SearchLogsParams.fields.text
	})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(LOGS))

export const searchTools = Toolkit.make(
	listOperations,
	resultView(listOperations, ROUTES),
	searchTraces,
	resultView(searchTraces, TRACES),
	searchLogs,
	resultView(searchLogs, LOGS),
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

const searchLogPage = Effect.fnUntraced(function* (search: typeof Search.Service, input: SearchLogsInput) {
	const answer = yield* search.searchLogs(
		SearchLogsParams.make(Struct.pick(input, ['app', 'cursor', 'level', 'limit', 'since', 'text', 'trace']))
	)
	const logs = withinBudget(
		Array.map(answer.logs, log => {
			const message = {
				nextTextOffset: Option.liftPredicate(input.textOffset + input.textLimit, next => next < log.message.length),
				text: sliceWhole(log.message, input.textOffset, input.textLimit)
			}
			const attrs = attributeWindow(
				Option.getOrElse(log.attrs, () => ({})),
				input
			)
			return {
				...Struct.omit(log, ['attrs', 'message']),
				...Struct.omit(attrs, ['attributes']),
				...Struct.omit(message, ['text']),
				attrs: Option.some(attrs.attributes),
				message: message.text,
				nextTextOffset: Option.orElse(message.nextTextOffset, () => attrs.nextTextOffset)
			}
		}),
		log =>
			log.message.length +
			log.attrs.pipe(
				Option.getOrElse(() => ({})),
				Record.values,
				Array.map(value => `${value}`.length),
				Number.sumAll
			)
	)
	// A page cut short by the budget continues after its last row, as a full one does.
	return {
		logs,
		nextCursor:
			logs.length < answer.logs.length
				? Option.map(Array.last(logs), log => LogCursor.make({id: log.id, time: log.at}))
				: answer.nextCursor,
		since: input.since,
		text: input.text
	}
})

export const searchToolHandlers = searchTools.toLayer(
	Effect.gen(function* () {
		const search = yield* Search
		return searchTools.of({
			list_operations: input =>
				Effect.map(search.listRoutes(input), answer => ({
					nextCursor: answer.nextCursor,
					routes: answer.routes,
					since: input.since
				})),
			list_operations_view: input => renderMcp(h => routesView(h, input.result.routes, input.result.since)),
			measure_latency: search.measureLatency,
			search_logs: input => searchLogPage(search, input),
			search_logs_view: input =>
				renderMcp(h =>
					logsView(h, input.result.logs, {
						since: input.result.since,
						text: Option.getOrElse(input.result.text, Function.constant(''))
					})
				),
			search_traces: input =>
				Effect.map(search.findTraces(input), answer => ({
					nextCursor: answer.nextCursor,
					since: input.since,
					traces: answer.traces
				})),
			search_traces_view: input =>
				Effect.flatMap(DateTime.now, now =>
					renderMcp(h => tracesView(h, foundRuns(input.result.traces, now), input.result.since))
				)
		})
	})
)
