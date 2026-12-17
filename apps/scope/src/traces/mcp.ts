import {
	Array,
	Duration,
	Effect,
	HashSet,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {SPAN_VIEW, WATERFALL} from './mcp-app.ts'
import {landedPage, landedTrace} from './screen.ts'
import {traceContent} from './web.ts'

import {CompactLog, ToolAttributes} from '#search/contract.ts'
import {attributesFlat, compactLog, diagnosticText} from '#search/results.ts'
import {
	AppName,
	DiagnosticQuery,
	DiagnosticRead,
	SpanId,
	SpanLocator,
	TelemetryError,
	TraceId,
	appName
} from '#telemetry/contract.ts'
import type {Attributes, DiagnosticLog, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {spanFailureText} from '#telemetry/screen.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {brokenSpans, diagnosis} from '#telemetry/shared.ts'

// The failing span's own lines the model reads; the page shows every span's.
const FAILURE_LOGS = 10
const SPAN_LOGS = 50
// Bound inline waterfall rows so one show_trace answer carries all key failures and timing offsets without extra calls or token bloat.
const TIMELINE_CAP = 12
const FAILURE_CAP = 8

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
	spanId: SpanId,
	traceId: TraceId
}) {}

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
	resultView(traceSpan, SPAN_VIEW)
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
				spanId: input.spanId,
				traceId: input.id
			})
		}, asTelemetryError)
		// The first page of a trace's or a span's details, as the page's read lands.
		const landed = Effect.fnUntraced(function* (id: TraceId, span: Option.Option<SpanLocator>) {
			return Option.getOrElse(
				yield* Stream.runHead(telemetry.watchDiagnostic(DiagnosticQuery.make({after: Option.none(), id, span}))),
				() => DiagnosticRead.cases.Missing.make({})
			)
		})
		// The trace as its page draws it, with one span open in place: the span asked for, else where it broke.
		const drawTrace = Effect.fnUntraced(function* (id: TraceId, asked: Option.Option<SpanId>) {
			const read = yield* telemetry.readTimeline(
				id,
				Option.match(asked, {onNone: () => ({slowest: true}), onSome: spanId => ({spanId})})
			)
			const open = Option.match(asked, {
				onNone: () => read.tree.failure,
				onSome: spanId =>
					pipe(
						read.tree.spans,
						Array.findFirst(span => span.spanId === spanId && span.traceId === id),
						Option.map(SpanLocator.of)
					)
			})
			const openPage = Effect.fnUntraced(function* (span: SpanLocator) {
				return Tuple.make(
					SpanLocator.key(span),
					landedPage(id, Option.some(span), yield* landed(id, Option.some(span)))
				)
			})
			const [logs, opened] = yield* Effect.all(
				[landed(id, Option.none()), Effect.forEach(Option.toArray(open), openPage, {concurrency: 1})],
				{concurrency: 'unbounded'}
			)
			const ready = landedTrace(read.tree, logs)
			const pages = Record.fromEntries(opened)
			return yield* renderMcp(h => traceContent(h, ready, {page: key => Option.getOrUndefined(Record.get(pages, key))}))
		}, asTelemetryError)
		return traceAppTools.of({
			show_trace: verdict,
			show_trace_view: input => drawTrace(input.result.id, Option.none()),
			trace_span: spanDetail,
			trace_span_view: input => drawTrace(input.result.traceId, Option.some(input.result.spanId))
		})
	})
)
