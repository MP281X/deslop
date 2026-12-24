import {Array, Duration, Effect, HashSet, Option, Record, Schema, Struct, Tuple, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {AppName, TelemetryError} from '@deslop/runtime/shared/activity'
import {DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

import {WATERFALL} from './mcp-app.ts'
import {outcomeOf} from './screen.ts'
import {brokenSetOf, groupedSteps} from './steps.ts'
import {traceView} from './web.ts'

import {CompactLog, ToolAttributes} from '#search/contract.ts'
import {attributesFlat, compactLog, tenth} from '#search/results.ts'
import {Side, SpanId, SpanLocator, TraceId, appName, sideOf} from '#telemetry/contract.ts'
import type {Attributes, DiagnosticLog, TraceTree} from '#telemetry/contract.ts'
import {spanFailureText} from '#telemetry/screen.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {diagnosticText, failureMessage} from '#telemetry/shared.ts'

// The failing span's own lines the model reads, and those of a span it opens.
const FAILURE_LOGS = 10
const SPAN_LOGS = 50
// show_trace's input: a trace, and optionally one of its spans to open.
class TraceInput extends Schema.Class<TraceInput, {readonly brand: unique symbol}>('scope/TraceInput')({
	id: Schema.annotateEncoded<typeof TraceId>({
		description: 'The full 32-hex trace id from list_operations, search_traces or search_logs.'
	})(TraceId),
	spanId: Schema.OptionFromOptionalKey(
		Schema.annotateEncoded<typeof SpanId>({
			description: 'A spanId from this trace’s timeline, to open that span with its attributes and logs.'
		})(SpanId)
	)
}) {}

export type CallOrder = typeof CallOrder.Type
// How calls of one step ran beside each other.
export const CallOrder = Schema.Literals(['one after another', 'together'])

// One step of the run, equal ones as one: when it started, how long it took in all, why it failed, and a spanId to open.
class TimelineStep extends Schema.Class<TimelineStep, {readonly brand: unique symbol}>('scope/TimelineStep')({
	app: Schema.OptionFromOptionalKey(AppName),
	calls: Schema.OptionFromOptionalKey(Schema.Int),
	detail: Schema.OptionFromOptionalKey(Schema.String),
	error: Schema.OptionFromOptionalKey(Schema.String),
	logs: Schema.OptionFromOptionalKey(Schema.Array(Schema.String)),
	ms: DurationFromFiniteMillis,
	name: Schema.String,
	offsetMs: DurationFromFiniteMillis,
	order: Schema.OptionFromOptionalKey(CallOrder),
	side: Schema.OptionFromOptionalKey(Side),
	slowestMs: Schema.OptionFromOptionalKey(DurationFromFiniteMillis),
	spanId: SpanId,
	stream: Schema.OptionFromOptionalKey(Schema.Literal(true)),
	traceId: Schema.OptionFromOptionalKey(TraceId),
	under: Schema.OptionFromOptionalKey(Schema.String)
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

export class TraceVerdict extends Schema.Class<TraceVerdict, {readonly brand: unique symbol}>('scope/TraceVerdict')({
	app: Schema.OptionFromOptionalKey(AppName),
	id: TraceId,
	ms: DurationFromFiniteMillis,
	omitted: Schema.OptionFromOptionalKey(Schema.Int),
	route: Schema.OptionFromOptionalKey(Schema.String),
	span: Schema.OptionFromOptionalKey(SpanDetail),
	spans: Schema.Int,
	startedBy: Schema.OptionFromOptionalKey(Schema.Struct({name: Schema.String, traceId: TraceId})),
	timeline: Schema.Array(TimelineStep)
}) {}

const showTrace = Tool.make('show_trace', {
	description: `Where a run’s time went, in ms: equal steps are one row with their calls, the time they took in all and whether they ran one after another or together; A > B is a step that its child fills. Steps under 1% of the run are only counted in omitted. Failed steps come with their error, the first with its logs. A stream is not counted in the run’s length. Pass a timeline spanId (with that span's traceId as id when present) for its timing, failure text, attributes and first ${SPAN_LOGS} log lines; span.more says search_logs by trace reads further lines.`,
	failure: TelemetryError,
	parameters: TraceInput,
	success: TraceVerdict
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(WATERFALL))

export const traceAppTools = Toolkit.make(showTrace, resultView(showTrace, WATERFALL))

// What the model and inline waterfall share: a single chronological timeline with errors and logs attached to the relevant spans.
export function verdictOf(
	tree: TraceTree,
	failureLogs: readonly DiagnosticLog[],
	diagnostics: Readonly<Record<string, {attributes: Attributes; message: Option.Option<string>}>> = {}
) {
	const plan = groupedSteps(tree)
	const traceApp = Option.map(plan.root, span => appName(span.service))
	const traceSide = Option.flatMap(plan.root, span => sideOf(span.service, span.runtime))
	return TraceVerdict.make({
		app: traceApp,
		id: tree.id,
		ms: tenth(outcomeOf(tree).duration),
		omitted: Option.liftPredicate(plan.omitted, count => count > 0),
		route: Option.map(plan.root, span => diagnosticText(span.name)),
		span: Option.none(),
		spans: plan.spans,
		startedBy: Option.map(plan.startedBy, span => ({name: diagnosticText(span.name), traceId: span.traceId})),
		timeline: Array.map(plan.rows, step => {
			const calls = Option.liftPredicate(step.calls, count => count > 1)
			const failure = Option.map(step.failed, span => {
				const diagnostic = diagnostics[SpanLocator.key(span)]
				return spanFailureText(span, Option.fromUndefinedOr(diagnostic?.attributes), diagnostic?.message)
			})
			return TimelineStep.make({
				app: Option.liftPredicate(appName(step.span.service), value => !Option.contains(traceApp, value)),
				calls,
				detail: Option.flatMap(failure, Struct.get('detail')),
				error: pipe(failure, Option.flatMap(Struct.get('error')), Option.map(diagnosticText)),
				logs: pipe(
					tree.failure,
					Option.filter(locator => SpanLocator.same(step.span, locator) && Array.isReadonlyArrayNonEmpty(failureLogs)),
					Option.map(() => Array.map(failureLogs, log => diagnosticText(log.message)))
				),
				ms: tenth(step.ms),
				name: step.name,
				offsetMs: tenth(Duration.subtract(step.first.offsetMs, plan.from)),
				order: Option.as(calls, step.together ? ('together' as const) : ('one after another' as const)),
				side: Option.filter(sideOf(step.span.service, step.span.runtime), side => !Option.contains(traceSide, side)),
				slowestMs: Option.as(calls, tenth(step.slowestMs)),
				spanId: step.span.spanId,
				stream: step.first.streamed ? Option.some(true as const) : Option.none(),
				traceId: Option.liftPredicate(step.span.traceId, id => id !== tree.id),
				under: step.under
			})
		})
	})
}

export const traceAppHandlers = traceAppTools.toLayer(
	Effect.gen(function* () {
		const telemetry = yield* Telemetry
		function logsOf(ids: readonly TraceId[], span: SpanLocator, limit: number) {
			return telemetry.readLogs(ids, Option.some(span), Option.none(), limit)
		}
		const failureAttributes = Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
			return yield* Effect.map(
				telemetry.readAttributes(ids, span),
				Option.map(row => Tuple.make(SpanLocator.key(span), {attributes: row.attributes, message: failureMessage(row)}))
			)
		})
		const verdict = Effect.fnUntraced(function* (id: TraceId) {
			const read = yield* telemetry.readTimeline(id)
			const logs = yield* Option.match(read.tree.failure, {
				onNone: () => Effect.succeed(Array.empty<DiagnosticLog>()),
				onSome: span => Effect.map(logsOf(read.ids, span, FAILURE_LOGS), Struct.get('logs'))
			})
			// Only the failures shown need their full messages beyond the live timeline's frame limit.
			const [attributeRows, attributeErrors] = yield* pipe(
				groupedSteps(read.tree).rows,
				Array.map(Struct.get('failed')),
				Array.getSomes,
				Effect.partition(span => failureAttributes(read.ids, SpanLocator.of(span)), {concurrency: 4})
			)
			if (Array.isArrayNonEmpty(attributeErrors)) {
				yield* Effect.logWarning('Failed to read timeline span attributes', attributeErrors)
			}
			return verdictOf(read.tree, logs, Record.fromEntries(Array.getSomes(attributeRows)))
		}, asTelemetryError)
		const spanDetail = Effect.fnUntraced(function* (id: TraceId, spanId: SpanId) {
			const read = yield* telemetry.readTimeline(id, Option.some(spanId))
			const found = Array.findFirst(read.tree.spans, span => span.spanId === spanId && span.traceId === id)
			if (Option.isNone(found)) {
				return yield* TelemetryError.make({message: `Trace ${id} has no span ${spanId}; take one from its timeline.`})
			}
			const span = SpanLocator.of(found.value)
			const kept = yield* telemetry.readAttributes(read.ids, span)
			if (Option.isNone(kept)) {
				return yield* TelemetryError.make({message: `Span ${spanId} is no longer kept; show_trace the trace again.`})
			}
			const page = yield* logsOf(read.ids, span, SPAN_LOGS)
			const broken = brokenSetOf(read.tree)
			// A subscription whose connection dropped passed, and still says so.
			const said =
				found.value.status === 'failed' ||
				HashSet.has(broken, SpanLocator.key(found.value)) ||
				(found.value.streamed && Option.isSome(kept.value.error))
			return SpanDetail.make({
				app: appName(found.value.service),
				attributes: Option.getOrElse(attributesFlat(kept.value.attributes, kept.value.name), () => ({})),
				error: said
					? Option.map(
							spanFailureText(found.value, Option.some(kept.value.attributes), failureMessage(kept.value)).error,
							diagnosticText
						)
					: Option.none(),
				logs: Array.map(page.logs, compactLog),
				more: Option.isSome(page.next),
				ms: Duration.toMillis(found.value.durationMs),
				name: diagnosticText(found.value.name),
				offsetMs: Duration.toMillis(Duration.subtract(found.value.offsetMs, groupedSteps(read.tree).from)),
				spanId,
				traceId: id
			})
		}, asTelemetryError)
		// A step read whole, for the card that opens it.
		const stepOf = Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
			const kept = yield* telemetry.readAttributes(ids, span)
			const page = yield* logsOf(ids, span, SPAN_LOGS)
			return Option.map(kept, row => ({attributes: row.attributes, key: SpanLocator.key(span), logs: page.logs}))
		})
		// The run as its answer, one step of it read whole: the span asked for, which starts open, else where it broke.
		const drawTrace = Effect.fnUntraced(function* (id: TraceId, asked: Option.Option<SpanLocator>) {
			const read = yield* telemetry.readTimeline(id, Option.map(asked, Struct.get('spanId')))
			const steps = yield* pipe(
				asked,
				Option.orElse(() => read.tree.failure),
				Option.toArray,
				Effect.forEach(span => stepOf(read.ids, span), {concurrency: 1})
			)
			return yield* renderMcp(h => traceView(h, read.tree, {asked, read: Option.flatten(Array.head(steps))}))
		}, asTelemetryError)
		return traceAppTools.of({
			show_trace: input =>
				Effect.zipWith(
					verdict(input.id),
					Effect.forEach(Option.toArray(input.spanId), spanId => spanDetail(input.id, spanId), {concurrency: 1}),
					(answer, spans) => TraceVerdict.make(Struct.evolve(answer, {span: () => Array.head(spans)})),
					{concurrent: true}
				),
			show_trace_view: input =>
				Option.match(input.result.span, {
					onNone: () => drawTrace(input.result.id, Option.none()),
					onSome: span => drawTrace(span.traceId, Option.some(SpanLocator.of(span)))
				})
		})
	})
)
