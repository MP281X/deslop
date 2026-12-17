import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	HashSet,
	Layer,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {clockIn, countFormat, countOf, durationOf, inZone, noMatchOf, noneOf} from '@deslop/components/format'
import {Waterfall} from '@deslop/components/web/chart'
import {Button} from '@deslop/components/web/controls'
import {Block, BlockLabel, Code, Facts, Wrap} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Meta, RowButton, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'
import {McpFragment, appOnly, appView, layerMcpView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {milliseconds, unitOf} from './screen.ts'
import {logTable} from './web.ts'

import {appTitle} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {CompactLog, ToolAttributes} from '#search/contract.ts'
import type {TraceRow, TracesAnswer} from '#search/contract.ts'
import {attributesFlat, compactLog, diagnosticText} from '#search/results.ts'
import {AppName, SpanId, SpanLocator, TelemetryError, TraceId, appName} from '#telemetry/contract.ts'
import type {Attributes, DiagnosticLog, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {httpStatusLabel, spanFailureText} from '#telemetry/screen.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {brokenSpans, diagnosis} from '#telemetry/shared.ts'

const WATERFALL: AppUri = 'ui://scope/trace-waterfall'
const SPAN_VIEW: AppUri = 'ui://scope/trace-span'
const OPEN_TRACE = 'open_trace'
const OPEN_SPAN = 'open_span'
// The failing span's own lines the model reads; the page shows every span's.
const FAILURE_LOGS = 10
const SPAN_LOGS = 50
// Bound inline waterfall rows so one show_trace answer carries all key failures and timing offsets without extra calls or token bloat.
const TIMELINE_CAP = 12
const FAILURE_CAP = 8

const TRACE_COLUMNS = {
	duration: {end: true, label: 'Duration', width: 'max-content'},
	name: {label: 'Trace', width: 'minmax(0, 1fr)'},
	spans: {end: true, label: 'Spans', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

export const TRACES: AppUri = 'ui://scope/traces'

class TraceInput extends Schema.Class<TraceInput, {readonly brand: unique symbol}>('scope/TraceInput')({
	id: Schema.annotateEncoded<typeof TraceId>({
		description: 'The full 32-hex trace id from list_operations, search_traces or search_logs.'
	})(TraceId)
}) {}

// trace_span's input: a span of a trace show_trace drew.
class SpanInput extends TraceInput.extend<SpanInput>('scope/SpanInput')({spanId: SpanId}) {}

// One bounded span on the trace's timeline: timing offset, duration, failure detail when broken, and its spanId for trace_span.
class TimelineSpan extends Schema.Class<TimelineSpan, {readonly brand: unique symbol}>('scope/TimelineSpan')({
	app: Schema.OptionFromOptionalKey(AppName),
	detail: Schema.OptionFromOptionalKey(Schema.String),
	error: Schema.OptionFromOptionalKey(Schema.String),
	logs: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	ms: Schema.Finite,
	name: Schema.String,
	offsetMs: Schema.Finite,
	spanId: SpanId,
	traceId: Schema.OptionFromOptionalKey(TraceId)
}) {}

export class TraceVerdict extends Schema.Class<TraceVerdict, {readonly brand: unique symbol}>('scope/TraceVerdict')({
	app: Schema.OptionFromOptionalKey(AppName),
	id: TraceId,
	ms: Schema.Finite,
	omitted: Schema.OptionFromOptionalKey(Schema.Int),
	operation: Schema.OptionFromOptionalKey(Schema.String),

	spans: Schema.Int,
	timeline: Schema.Array(TimelineSpan)
}) {}

export class SpanDetail extends Schema.Class<SpanDetail, {readonly brand: unique symbol}>('scope/SpanDetail')({
	app: AppName,
	attributes: ToolAttributes,
	error: Schema.OptionFromOptionalKey(Schema.String),
	logs: Schema.Array(CompactLog),
	more: Schema.Boolean,
	ms: Schema.Finite,
	name: Schema.String,
	offsetMs: Schema.Finite,
	traceId: TraceId
}) {}

// What a view leads with: the app's name before an operation that does not already say it.
function titled(app: Option.Option<AppName>, name: string) {
	return Option.match(app, {
		onNone: () => name,
		onSome: found => {
			const title = appTitle(found)
			return String.startsWith(String.toLowerCase(name), String.toLowerCase(title)) ? name : `${title} · ${name}`
		}
	})
}

function utc(at: DateTime.Utc) {
	return `${inZone(DateTime.makeZonedUnsafe(at, {timeZone: 'UTC'}), 'day')} · ${clockIn(at, 'UTC', 'second')}`
}

// A trace row's failure, `span: message`, without what the row already says: the operation's own name, or a bare HTTP status line.
export function failureLine(text: string, operation: string) {
	const parts = Option.getOrUndefined(String.match(text, /^(?<span>[^:]+): (?<body>[\s\S]*)$/u))?.groups
	const span = parts?.['span'] ?? ''
	const body = parts?.['body'] ?? text
	return pipe(
		body,
		String.match(/^StatusCode error \((?<code>\d{3}) \w+ https?:\/\/[^\s)]+\)$/u),
		Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['code'])),
		Option.match({
			onNone: () => (span === operation ? body : text),
			onSome: code =>
				String.isEmpty(span) || span === operation ? httpStatusLabel(code) : `${span} · ${httpStatusLabel(code)}`
		})
	)
}

// search_traces' rows, each with the arguments that open its waterfall: its start in UTC, its operation and duration, a failure in red under it.
export function tracesView(
	h: WebHost,
	rows: readonly (readonly [row: TraceRow, open: string])[],
	options: {readonly more: boolean}
) {
	if (!Array.isReadonlyArrayNonEmpty(rows)) return Empty(h, {symbol: 'magnifyingglass', title: noMatchOf('traces')})
	const first = Array.headNonEmpty(rows)[0]
	const sameApp = Array.every(rows, entry => entry[0].app === first.app)
	const sameOperation = sameApp && Array.every(rows, entry => entry[0].operation === first.operation)
	function nameOf(row: TraceRow) {
		if (sameOperation) return utc(row.at)
		return sameApp ? row.operation : `${appTitle(row.app)} · ${row.operation}`
	}
	const appLabel = sameApp ? appTitle(first.app) : 'Traces'
	const title = sameOperation ? titled(Option.some(first.app), first.operation) : appLabel
	return Block(h, {flush: true, key: 'traces', label: title}).children(
		BlockLabel(h, {
			count: rows.length,
			label: title,
			lead: sameApp ? appMark(h, first.app) : undefined,
			trailing: 'UTC'
		}),
		Table(h, {
			columns: [TRACE_COLUMNS.name, TRACE_COLUMNS.spans, TRACE_COLUMNS.duration],
			key: 'traces',
			label: title,
			rows: Array.map(rows, entry => {
				const row = entry[0]
				const failure = Option.map(row.failure, text => failureLine(text, row.operation))
				const relay = Array.join(Array.getSomes([row.server, row.tool]), '/')
				const failed = Option.isSome(failure) ? ', failed' : ''
				return TableRow(h, {key: row.id, wrap: Option.isSome(failure)}).children(
					Cell(h, TRACE_COLUMNS.name, {name: true}).children(
						RowButton(h, {
							label: `${nameOf(row)}, ${countOf(row.spans, 'span', 'spans')}, ${durationOf(row.ms)}${failed}`
						})
							.attrs({'data-args': entry[1], 'data-call': OPEN_TRACE})
							.children(Text(h, {text: nameOf(row), tone: Option.isSome(failure) ? 'error' : undefined})),
						!sameOperation && Meta(h, utc(row.at)),
						!String.isEmpty(relay) && Meta(h, relay),
						Option.getOrUndefined(Option.map(failure, text => Text(h, {text, tone: 'error'})))
					),
					Cell(h, TRACE_COLUMNS.spans).children(countFormat.format(row.spans)),
					Cell(h, TRACE_COLUMNS.duration).children(durationOf(row.ms))
				)
			})
		}),
		options.more && Meta(h, 'More available').attr('role', 'note')
	)
}

// show_trace's timeline on one clock, each span with the arguments that open it: a failing span says why under its row, with the lines it wrote.
export function waterfallView(h: WebHost, verdict: TraceVerdict, opens: readonly string[]) {
	const title = titled(
		verdict.app,
		Option.getOrElse(verdict.operation, () => String.slice(verdict.id, 0, 7))
	)
	const unit = unitOf(Duration.millis(verdict.ms))
	const total = Number.max(verdict.ms, 0)
	return Block(h, {flush: true, key: 'trace', label: title}).children(
		BlockLabel(h, {
			label: title,
			lead: Option.getOrUndefined(Option.map(verdict.app, app => appMark(h, app))),
			// The trace's id, its start shown and the whole of it kept for copy, then its length.
			trailing: Wrap(h).children(
				Text(h, {full: verdict.id, text: String.slice(verdict.id, 0, 7)}),
				durationOf(Duration.millis(verdict.ms))
			)
		}),
		Array.isReadonlyArrayEmpty(verdict.timeline)
			? Empty(h, {symbol: 'list.bullet', title: noneOf('spans')})
			: Waterfall.Root(h).children(
					Waterfall.Scale(h, {
						start: countOf(verdict.spans, 'span', 'spans'),
						ticks: Array.makeBy(5, index => (total === 0 && index > 0 ? '' : unit.show((total * index) / 4))),
						unit: unit.label
					}),
					// Each span opens in place what it holds: why it failed, its lines, where and when it ran; Attributes opens the whole span. A failed span starts open.
					Array.map(verdict.timeline, (span, index) => {
						const failed = Option.isSome(span.error)
						const left = total > 0 ? Number.clamp(span.offsetMs / total, {maximum: 1, minimum: 0}) : 0
						const exact = milliseconds(span.ms)
						const key = `${Option.getOrElse(span.traceId, () => verdict.id)}:${span.spanId}`
						const state = failed ? ', failed' : ''
						return Waterfall.Fold(
							h,
							{
								depth: 0,
								key,
								label: `${span.name}, ${exact} at +${milliseconds(span.offsetMs)}${state}`,
								left,
								name: span.name,
								open: failed,
								root: false,
								state: failed ? 'error' : undefined,
								value: durationOf(Duration.millis(span.ms)),
								// A span of no length draws no bar, whatever the trace's length.
								width: total > 0 ? Number.min(span.ms / total, 1 - left) : 0
							},
							[
								Option.getOrUndefined(Option.map(span.error, text => Notice(h, {text, tone: 'error'}))),
								Option.getOrUndefined(
									pipe(
										span.logs,
										Option.filter(Array.isReadonlyArrayNonEmpty),
										Option.map(lines => Code(h).children(Array.join(lines, '\n')))
									)
								),
								Facts(h, 'facts', [
									...Option.toArray(Option.map(span.app, app => ({label: 'App', value: appTitle(app)}))),
									...Option.toArray(Option.map(span.detail, text => ({label: 'Detail', value: text}))),
									{label: 'Start', value: `+${milliseconds(span.offsetMs)}`},
									{label: 'Duration', value: exact}
								]),
								Button(h).attrs({'data-args': opens[index], 'data-call': OPEN_SPAN}).children('Attributes')
							]
						)
					})
				),
		Option.getOrUndefined(
			Option.map(verdict.omitted, omitted =>
				Meta(h, `${countOf(omitted, 'span', 'spans')} omitted`).attr('role', 'note')
			)
		)
	)
}

// trace_span's span, with the arguments that open its trace: why it failed, when it ran, its attributes and its first lines.
export function spanView(h: WebHost, span: SpanDetail, trace: string) {
	const status = pipe(
		span.attributes,
		Record.get('http.response.status_code'),
		Option.map(code => `${code}`),
		Option.filter(code => Option.exists(Number.parse(code), found => found >= 400))
	)
	const headline = Option.orElse(span.error, () => Option.map(status, httpStatusLabel))
	const title = titled(Option.some(span.app), span.name)
	return Block(h, {key: 'span', label: title}).children(
		BlockLabel(h, {
			label: title,
			lead: appMark(h, span.app),
			trailing: Wrap(h).children(
				Text(h, {full: span.traceId, text: String.slice(span.traceId, 0, 7)}),
				Button(h).attrs({'data-args': trace, 'data-call': OPEN_TRACE}).children('Trace')
			)
		}),
		Option.getOrUndefined(Option.map(headline, text => Notice(h, {text, tone: 'error'}))),
		Facts(h, 'facts', [
			...(span.offsetMs > 0 ? [{label: 'Start', value: `+${milliseconds(span.offsetMs)}`}] : []),
			{label: 'Duration', value: milliseconds(span.ms)},
			...pipe(
				Record.toEntries(span.attributes),
				// What the headline already says is not repeated among the attributes.
				Array.filter(
					entry =>
						!pipe(
							headline,
							Option.zipWith(status, (line, code) => Tuple.make(line, code)),
							Option.exists(
								said =>
									String.includes(said[0], said[1]) &&
									(entry[0] === 'http.response.status_code' || (entry[0] === 'error.type' && `${entry[1]}` === said[1]))
							)
						)
				),
				Array.map(entry => ({label: entry[0], value: Text(h, {text: `${entry[1]}`})}))
			)
		]),
		Array.isReadonlyArrayNonEmpty(span.logs) &&
			logTable(h, {
				key: 'logs',
				rows: Array.map(span.logs, (log, index) => ({
					failed: log.level === 'error',
					id: `${index}`,
					level: log.level,
					target: Option.none(),
					text: log.message,
					time: clockIn(log.at, 'UTC', 'second')
				}))
			}),
		span.more && Meta(h, `Showing first ${span.logs.length} logs · More available`).attr('role', 'note')
	)
}

const showTrace = Tool.make('show_trace', {
	description:
		'Trace timeline in ms, prioritizing failed and slow spans. Primary failure includes logs. Use trace_span for attributes or more logs.',
	failure: TelemetryError,
	parameters: TraceInput,
	success: TraceVerdict
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(WATERFALL))

const traceSpan = Tool.make('trace_span', {
	description: `One span from show_trace. Use its traceId as id when present, otherwise the top-level id. Returns its timing, failure text, attributes and first ${SPAN_LOGS} log lines; more says it has further lines, which search_logs reads by trace.`,
	failure: TelemetryError,
	parameters: SpanInput,
	success: SpanDetail
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(SPAN_VIEW))

export const traceAppTools = Toolkit.make(
	showTrace,
	traceSpan,
	resultView(showTrace, WATERFALL),
	resultView(traceSpan, SPAN_VIEW),
	// A view's drill-downs read again by id: a trace row or a span's Trace button opens the waterfall, a waterfall row its span.
	Tool.make(OPEN_TRACE, {
		description: 'The timeline of show_trace read for a trace id, drawn for the waterfall view.',
		failure: TelemetryError,
		parameters: TraceInput,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(WATERFALL)),
	Tool.make(OPEN_SPAN, {
		description: 'The span of trace_span read for a span, drawn for the span view.',
		failure: TelemetryError,
		parameters: SpanInput,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(SPAN_VIEW))
)

const chronologicalOrder: Order.Order<TraceSpan> = pipe(
	Order.mapInput(Duration.Order, (span: TraceSpan) => span.offsetMs),
	Order.combine(Order.mapInput(Order.Number, (span: TraceSpan) => span.depth)),
	Order.combine(Order.mapInput(Order.flip(Duration.Order), (span: TraceSpan) => span.durationMs)),
	Order.combine(Order.mapInput(Order.String, (span: TraceSpan) => SpanLocator.key(span)))
)

const significantOrder: Order.Order<TraceSpan> = pipe(
	Order.mapInput(Order.flip(Duration.Order), (span: TraceSpan) => span.durationMs),
	Order.combine(Order.mapInput(Order.Number, (span: TraceSpan) => span.depth)),
	Order.combine(Order.mapInput(Duration.Order, (span: TraceSpan) => span.offsetMs)),
	Order.combine(Order.mapInput(Order.String, (span: TraceSpan) => SpanLocator.key(span)))
)

function brokenSetOf(tree: TraceTree) {
	const origins = brokenSpans(tree.spans)
	return Option.match(tree.failure, {
		onNone: () => origins,
		onSome: locator => HashSet.add(origins, SpanLocator.key(locator))
	})
}

function selectTimeline(tree: TraceTree) {
	const root = pipe(
		tree.spans,
		Array.findFirst(span => span.depth === 0),
		Option.orElse(() => Array.head(tree.spans))
	)
	const broken = brokenSetOf(tree)
	const rootKey = Option.map(root, SpanLocator.key)
	// Exclude a non-broken root wrapper when children exist so the waterfall never duplicates the header operation.
	const rootExcluded = Option.exists(root, span => tree.spans.length > 1 && !HashSet.has(broken, SpanLocator.key(span)))
	const candidates = rootExcluded
		? Array.filter(tree.spans, span => !Option.contains(rootKey, SpanLocator.key(span)))
		: tree.spans
	if (candidates.length <= TIMELINE_CAP) {
		const selected = Array.sort(candidates, chronologicalOrder)
		return {
			broken,
			omitted: Number.max(0, tree.spans.length + tree.omitted - selected.length - (rootExcluded ? 1 : 0)),
			root,
			selected
		}
	}
	const primary = Option.flatMap(tree.failure, locator =>
		Array.findFirst(candidates, span => SpanLocator.same(span, locator))
	)
	const otherFailures = pipe(
		candidates,
		Array.filter(
			span =>
				HashSet.has(broken, SpanLocator.key(span)) && !Option.exists(primary, found => SpanLocator.same(span, found))
		),
		Array.sort(chronologicalOrder)
	)
	const allFailures = [...Option.toArray(primary), ...otherFailures]
	const primaryFailures = Array.take(allFailures, FAILURE_CAP)
	const extraFailures = Array.drop(allFailures, FAILURE_CAP)
	const context = pipe(
		candidates,
		Array.filter(span => !HashSet.has(broken, SpanLocator.key(span))),
		Array.sort(significantOrder)
	)
	const selected = pipe(
		[...primaryFailures, ...Array.take(context, TIMELINE_CAP - primaryFailures.length), ...extraFailures],
		Array.take(TIMELINE_CAP),
		Array.sort(chronologicalOrder)
	)
	return {
		broken,
		omitted: Number.max(0, tree.spans.length + tree.omitted - selected.length - (rootExcluded ? 1 : 0)),
		root,
		selected
	}
}

// What the model and inline waterfall share: a single chronological timeline with errors and logs attached to the relevant spans.
export function verdictOf(
	tree: TraceTree,
	failureLogs: readonly DiagnosticLog[],
	spanAttributes: Readonly<Record<string, Attributes>> = {}
) {
	const plan = selectTimeline(tree)
	const traceApp = Option.map(plan.root, span => appName(span.service))
	return TraceVerdict.make({
		app: traceApp,
		id: tree.id,
		ms: Duration.toMillis(tree.durationMs),
		omitted: Option.liftPredicate(plan.omitted, count => count > 0),
		operation: Option.map(plan.root, span => diagnosticText(span.name)),
		spans: tree.spans.length + tree.omitted,
		timeline: Array.map(plan.selected, span => {
			const key = SpanLocator.key(span)
			const failed = HashSet.has(plan.broken, key)
			const spanApp = appName(span.service)
			const failure = failed ? spanFailureText(span, Record.get(spanAttributes, key)) : undefined
			return TimelineSpan.make({
				app: Option.liftPredicate(spanApp, value => !Option.contains(traceApp, value)),
				detail: Predicate.isUndefined(failure) ? Option.none() : failure.detail,
				error: Predicate.isUndefined(failure) ? Option.none() : Option.map(failure.error, diagnosticText),
				logs: pipe(
					tree.failure,
					Option.filter(locator => SpanLocator.same(span, locator) && Array.isReadonlyArrayNonEmpty(failureLogs)),
					Option.map(() => Array.map(failureLogs, log => pipe(log.message, diagnosticText, String.slice(0, 300))))
				),
				ms: Duration.toMillis(span.durationMs),
				name: diagnosticText(span.name),
				offsetMs: Number.max(0, Duration.toMillis(span.offsetMs)),
				spanId: span.spanId,
				traceId: Option.liftPredicate(span.traceId, id => id !== tree.id)
			})
		})
	})
}

// The waterfall with each span's arguments for open_span.
const drawWaterfall = Effect.fnUntraced(function* (verdict: TraceVerdict) {
	const opens = yield* Schema.encodeEffect(Schema.Array(Schema.fromJsonString(SpanInput)))(
		Array.map(verdict.timeline, span =>
			SpanInput.make({id: Option.getOrElse(span.traceId, Function.constant(verdict.id)), spanId: span.spanId})
		)
	)
	return yield* renderMcp(h => waterfallView(h, verdict, opens))
}, asTelemetryError)

// The span with its trace's arguments for open_trace.
const drawSpan = Effect.fnUntraced(function* (span: SpanDetail) {
	const trace = yield* Schema.encodeEffect(Schema.fromJsonString(TraceInput))(TraceInput.make({id: span.traceId}))
	return yield* renderMcp(h => spanView(h, span, trace))
}, asTelemetryError)

// search_traces' rows, each with its arguments for open_trace.
export const drawTraces = Effect.fn('McpApp.drawTraces')(function* (answer: TracesAnswer) {
	const opens = yield* Schema.encodeEffect(Schema.Array(Schema.fromJsonString(TraceInput)))(
		Array.map(answer.traces, row => TraceInput.make({id: row.id}))
	)
	return yield* renderMcp(h => tracesView(h, Array.zip(answer.traces, opens), {more: Option.isSome(answer.nextCursor)}))
}, asTelemetryError)

export const traceAppHandlers = traceAppTools.toLayer(
	Effect.gen(function* () {
		const telemetry = yield* Telemetry
		function logsOf(ids: readonly TraceId[], span: SpanLocator, limit: number) {
			return telemetry.readLogs(ids, Option.some(span), Option.none(), limit, {orphans: false})
		}
		const failureAttributes = Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
			return yield* Effect.map(
				telemetry.readAttributes(ids, span),
				Option.map(row => Tuple.make(SpanLocator.key(span), row.attributes))
			)
		})
		const verdict = Effect.fnUntraced(function* (input: TraceInput) {
			const read = yield* telemetry.readTimeline(input.id, {slowest: true})
			const logs = yield* Option.match(read.tree.failure, {
				onNone: () => Effect.succeed(Array.empty<DiagnosticLog>()),
				onSome: span => Effect.map(logsOf(read.ids, span, FAILURE_LOGS), Struct.get('logs'))
			})
			const plan = selectTimeline(read.tree)
			// Enrich failed timeline spans that lack an explicit StatusCode error message with their HTTP attributes.
			const [attributeRows, attributeErrors] = yield* pipe(
				plan.selected,
				Array.filter(
					span =>
						HashSet.has(plan.broken, SpanLocator.key(span)) &&
						!Option.exists(diagnosis(span), String.startsWith('StatusCode error ('))
				),
				Effect.partition(span => failureAttributes(read.ids, SpanLocator.of(span)), {concurrency: 4})
			)
			if (Array.isArrayNonEmpty(attributeErrors)) {
				yield* Effect.logWarning('Failed to read timeline span attributes', attributeErrors)
			}
			return verdictOf(read.tree, logs, Record.fromEntries(Array.getSomes(attributeRows)))
		}, asTelemetryError)
		const spanDetail = Effect.fnUntraced(function* (input: SpanInput) {
			const read = yield* telemetry.readTimeline(input.id, {spanId: input.spanId})
			const found = Array.findFirst(read.tree.spans, span => span.spanId === input.spanId && span.traceId === input.id)
			if (Option.isNone(found)) {
				return yield* TelemetryError.make({
					message: `Trace ${input.id} has no span ${input.spanId}; take one from show_trace.`
				})
			}
			const span = SpanLocator.of(found.value)
			const kept = yield* telemetry.readAttributes(read.ids, span)
			if (Option.isNone(kept)) {
				return yield* TelemetryError.make({
					message: `Span ${input.spanId} is no longer kept; show_trace the trace again.`
				})
			}
			const page = yield* logsOf(read.ids, span, SPAN_LOGS)
			const broken = brokenSetOf(read.tree)
			const failed = found.value.status === 'failed' || HashSet.has(broken, SpanLocator.key(found.value))
			return SpanDetail.make({
				app: appName(found.value.service),
				attributes: Option.getOrElse(
					attributesFlat(kept.value.attributes, kept.value.name, {failedSpan: kept.value.failed}),
					() => ({})
				),
				error: failed
					? Option.map(spanFailureText(found.value, Option.some(kept.value.attributes)).error, diagnosticText)
					: Option.none(),
				logs: Array.map(page.logs, compactLog),
				more: Option.isSome(page.next),
				ms: Duration.toMillis(found.value.durationMs),
				name: diagnosticText(found.value.name),
				offsetMs: Number.max(0, Duration.toMillis(found.value.offsetMs)),
				traceId: input.id
			})
		}, asTelemetryError)
		return traceAppTools.of({
			[OPEN_SPAN]: input => Effect.flatMap(spanDetail(input), drawSpan),
			[OPEN_TRACE]: input => Effect.flatMap(verdict(input), drawWaterfall),
			show_trace: verdict,
			show_trace_view: input => drawWaterfall(input.result),
			trace_span: spanDetail,
			trace_span_view: input => drawSpan(input.result)
		})
	})
)

export const traceAppResource = Layer.mergeAll(
	layerMcpView({name: 'Scope traces', tool: 'search_traces', uri: TRACES}),
	layerMcpView({name: 'Trace waterfall', tool: 'show_trace', uri: WATERFALL}),
	layerMcpView({name: 'Trace span', tool: 'trace_span', uri: SPAN_VIEW})
)
