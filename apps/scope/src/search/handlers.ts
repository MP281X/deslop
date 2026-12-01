import {
	Array,
	Boolean,
	Effect,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {
	FindTracesParams,
	FoundDiagnostic,
	LatencyAnswer,
	ListOperationsParams,
	LogRow,
	LogsAnswer,
	MeasureLatencyParams,
	OperationsAnswer,
	CompactLog,
	ReadTraceAnswer,
	ReadTraceParams,
	SearchLogsParams,
	ToolAttributes,
	TracesAnswer
} from './contract.ts'
import {Search, compactLog} from './server.ts'

import {LogCursor, SpanLocator, TelemetryError} from '#telemetry/contract.ts'

type TextWindow = typeof TextWindow.Type
const TextWindow = Schema.Struct({
	textLimit: pipe(
		Schema.Int.check(Schema.isBetween({maximum: 8000, minimum: 1})),
		Schema.withDecodingDefaultTypeKey(Effect.succeed(2000))
	),
	textOffset: pipe(Schema.Natural, Schema.withDecodingDefaultTypeKey(Effect.succeed(0)))
})

type AttributeWindow = typeof AttributeWindow.Type
const AttributeWindow = Schema.Struct({
	attribute: Schema.OptionFromOptionalKey(Schema.String),
	attributeCursor: Schema.OptionFromOptionalKey(Schema.String)
})

export const searchTools = Toolkit.make(
	Tool.make('list_operations', {
		description:
			'Inspect root operations failure-first with runs and latency; failedTraces counts runs with any failed span, even one the operation handled, and denied sign-ins are not failures. Use a failure or slowest trace id with read_trace, or continue the live list with nextCursor.',
		failure: TelemetryError,
		parameters: ListOperationsParams,
		success: OperationsAnswer
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true),
	Tool.make('search_traces', {
		description:
			'Find requests, actions or jobs by app, operation, span or word-prefix text, newest or slowest first; rows include MCP server/tool identity when recorded. Continue with nextCursor and the same filters, or read_trace(id) for a selected trace.',
		failure: TelemetryError,
		parameters: FindTracesParams,
		success: TracesAnswer
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true),
	Tool.make('read_trace', {
		description:
			'Read a trace’s spans (at=offset ms, ms=duration), longest first selection in tree order, plus failing ancestors; each span and parent has a trace+span locator. Pass nextOffset to continue. Select section=logs (one time order, each line naming its span: the cause of a failed step may sit on its job) or attributes and a span locator for bounded details. For logs, pass nextLogCursor to continue; nextTextOffset/nextAttribute continue truncated fields.',
		failure: TelemetryError,
		parameters: Schema.Struct({
			...ReadTraceParams.fields,
			...TextWindow.fields,
			...AttributeWindow.fields,
			logCursor: Schema.OptionFromOptionalKey(LogCursor),
			logLimit: pipe(
				Schema.Int.check(Schema.isBetween({maximum: 100, minimum: 1})),
				Schema.withDecodingDefaultTypeKey(Effect.succeed(20))
			),
			offset: pipe(Schema.Natural, Schema.withDecodingDefaultTypeKey(Effect.succeed(0))),
			section: pipe(
				Schema.Literals(['spans', 'logs', 'attributes']),
				Schema.withDecodingDefaultTypeKey(Effect.succeed('spans' as const))
			),
			span: Schema.OptionFromOptionalKey(SpanLocator)
		}),
		success: Schema.Struct({
			...ReadTraceAnswer.fields,
			attributes: Schema.OptionFromOptionalKey(ToolAttributes),
			logs: Schema.OptionFromOptionalKey(Schema.Array(CompactLog)),
			nextAttribute: Schema.OptionFromOptionalKey(Schema.String),
			nextLogCursor: Schema.OptionFromOptionalKey(LogCursor),
			nextOffset: Schema.OptionFromOptionalKey(Schema.Natural),
			nextTextOffset: Schema.OptionFromOptionalKey(Schema.Natural)
		})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true),
	Tool.make('search_logs', {
		description:
			'Find logs by text, app, severity or trace, newest first, including correlation ids for read_trace. Continue with nextCursor; textOffset and attributeCursor resume bounded messages and attributes with the same filters.',
		failure: TelemetryError,
		parameters: Schema.Struct({...SearchLogsParams.fields, ...TextWindow.fields, ...AttributeWindow.fields}),
		success: Schema.Struct({
			...LogsAnswer.fields,
			logs: Schema.Array(
				LogRow.mapFields(fields => ({
					...fields,
					nextAttribute: Schema.OptionFromOptionalKey(Schema.String),
					nextTextOffset: Schema.OptionFromOptionalKey(Schema.Natural)
				}))
			)
		})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true),
	Tool.make('measure_latency', {
		description:
			'Measure count, failedSpans and p50/p95/max milliseconds for an exact span name in one rolling window; failedSpans counts only spans of this name that failed themselves, unlike list_operations failedTraces; save this result before a change to compare later. Zero samples is no evidence of success; search_traces locates individual requests.',
		failure: TelemetryError,
		parameters: MeasureLatencyParams,
		success: LatencyAnswer
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

// Offsets count UTF-16 units; a window that would split a character takes all of it, and the next window skips the half already given.
function sliceWhole(text: string, offset: number, limit: number) {
	const startsInside = pipe(
		text,
		String.charCodeAt(offset),
		Option.exists(Number.between({maximum: 0xdf_ff, minimum: 0xdc_00}))
	)
	const endsInside = pipe(
		text,
		String.charCodeAt(offset + limit - 1),
		Option.exists(Number.between({maximum: 0xdb_ff, minimum: 0xd8_00}))
	)
	return String.slice(
		offset + Boolean.match(startsInside, {onFalse: Function.constant(0), onTrue: Function.constant(1)}),
		offset + limit + Boolean.match(endsInside, {onFalse: Function.constant(0), onTrue: Function.constant(1)})
	)(text)
}

function textWindow(text: string, offset: number, limit: number) {
	return {
		nextTextOffset: Option.liftPredicate(offset + limit, next => next < text.length),
		text: sliceWhole(text, offset, limit)
	}
}

// The leading rows whose text fits 64,000 characters, always at least one; past it, a page ends early and its continuation picks up the rest.
function withinBudget<A>(rows: readonly A[], size: (row: A) => number) {
	const [, kept] = Array.mapAccum(rows, 0, (used, row, index) => {
		const total = used + size(row)
		return [total, Option.liftPredicate(row, () => index === 0 || total <= 64_000)] as const
	})
	return Array.getSomes(Array.takeWhile(kept, Option.isSome))
}

function attributeWindow(
	attrs: Readonly<Record<string, string | number | boolean>>,
	input: {
		attribute: Option.Option<string>
		attributeCursor: Option.Option<string>
		textOffset: number
		textLimit: number
	}
) {
	const entries = pipe(
		attrs,
		Record.toEntries,
		Array.sort(Order.mapInput(Order.String, (entry: readonly [string, string | number | boolean]) => entry[0])),
		Array.filter(
			entry =>
				Option.match(input.attribute, {onNone: Function.constTrue, onSome: key => entry[0] === key}) &&
				Option.match(input.attributeCursor, {onNone: Function.constTrue, onSome: cursor => entry[0] > cursor})
		)
	)
	const page = Array.take(entries, 20)
	return {
		attributes: pipe(
			page,
			Array.map(entry => {
				if (Predicate.isString(entry[1])) {
					return [entry[0], sliceWhole(entry[1], input.textOffset, input.textLimit)] as const
				}
				return entry
			}),
			Record.fromEntries
		),
		nextAttribute: pipe(
			page,
			Array.last,
			Option.filter(() => entries.length > page.length),
			Option.map(entry => entry[0])
		),
		nextTextOffset: Option.liftPredicate(input.textOffset + input.textLimit, () =>
			Array.some(page, entry => Predicate.isString(entry[1]) && entry[1].length > input.textOffset + input.textLimit)
		)
	}
}
type TraceInput = typeof searchTools.tools.read_trace.parametersSchema.Type

const emptyTraceDetails = {
	attributes: Option.none(),
	logs: Option.none(),
	nextAttribute: Option.none(),
	nextLogCursor: Option.none(),
	nextOffset: Option.none(),
	nextTextOffset: Option.none()
}

function traceAttributes(attrs: Readonly<Record<string, string | number | boolean>>, input: TraceInput) {
	return pipe(
		input.attribute,
		Option.filter(key => !Record.has(attrs, key)),
		Option.match({
			onNone: () => {
				const window = attributeWindow(attrs, input)
				return Result.succeed({...window, attributes: Option.some(window.attributes)})
			},
			onSome: key =>
				Result.fail(
					TelemetryError.make({
						message: pipe(
							Record.keys(attrs),
							Array.sort(Order.String),
							Array.take(20),
							Array.match({
								onEmpty: () => `Unknown attribute ${key}; this span has no attributes.`,
								onNonEmpty: keys =>
									`Unknown attribute ${key}; omit attribute to page through them all, which start with ${Array.join(keys, ', ')}.`
							})
						)
					})
				)
		})
	)
}

function diagnosticResult(answer: Effect.Success<ReturnType<typeof Search.Service.readDiagnostic>>, input: TraceInput) {
	const metadata = {...emptyTraceDetails, ...Struct.pick(answer, ['at', 'failure', 'id', 'ms', 'omitted']), spans: []}
	if (FoundDiagnostic.isAnyOf(['Attributes'])(answer)) {
		return Result.map(
			traceAttributes(
				Option.getOrElse(answer.attrs, () => ({})),
				input
			),
			result => ({...metadata, ...result})
		)
	}
	const logs = withinBudget(
		Array.map(answer.page.logs, row => ({
			id: row.id,
			log: {...compactLog(row), message: sliceWhole(row.message, input.textOffset, input.textLimit)},
			whole: row.message
		})),
		row => row.log.message.length
	)
	return Result.succeed({
		...metadata,
		logs: Option.some(Array.map(logs, row => row.log)),
		nextLogCursor: Boolean.match(logs.length < answer.page.logs.length, {
			onFalse: () => answer.page.next,
			onTrue: () => Option.map(Array.last(logs), row => ({id: row.id, time: row.log.at}))
		}),
		nextTextOffset: Option.liftPredicate(input.textOffset + input.textLimit, next =>
			Array.some(logs, row => row.whole.length > next)
		)
	})
}

function spanResult(answer: Effect.Success<ReturnType<typeof Search.Service.readSpans>>, input: TraceInput) {
	return {
		...emptyTraceDetails,
		...answer,
		nextTextOffset: Option.liftPredicate(input.textOffset + input.textLimit, next =>
			Array.some(answer.spans, span => Option.exists(span.error, error => error.length > next))
		),
		spans: Array.map(answer.spans, span => ({
			...span,
			error: Option.map(span.error, error => sliceWhole(error, input.textOffset, input.textLimit))
		}))
	}
}

function logPage(answer: LogsAnswer, input: typeof searchTools.tools.search_logs.parametersSchema.Type) {
	const logs = withinBudget(
		Array.map(answer.logs, log => {
			const message = textWindow(log.message, input.textOffset, input.textLimit)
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
			Number.sumAll(Array.map(Record.values(Option.getOrElse(log.attrs, () => ({}))), value => `${value}`.length))
	)
	// A page cut short by the budget continues after its last row, as a full one does.
	return {
		logs,
		nextCursor: Boolean.match(logs.length < answer.logs.length, {
			onFalse: () => answer.nextCursor,
			onTrue: () => Option.map(Array.last(logs), log => ({id: log.id, time: log.at}))
		})
	}
}

export const searchToolHandlers = searchTools.toLayer(
	Effect.gen(function* () {
		const search = yield* Search
		return searchTools.of({
			list_operations: search.listOperations,
			measure_latency: search.measureLatency,
			read_trace: input => {
				if (input.section === 'spans') {
					return Effect.map(search.readSpans(input, input.offset, input.span), answer => spanResult(answer, input))
				}
				return Effect.flatMap(
					search.readDiagnostic({...input, cursor: input.logCursor, section: input.section}),
					answer =>
						Effect.fromResult<typeof searchTools.tools.read_trace.successSchema.Type, TelemetryError>(
							diagnosticResult(answer, input)
						)
				)
			},
			search_logs: input => Effect.map(search.searchLogs(input), answer => logPage(answer, input)),
			search_traces: search.findTraces
		})
	})
)
