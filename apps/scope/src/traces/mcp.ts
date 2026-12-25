import {Array, DateTime, Duration, Effect, HashSet, Option, Record, Schema, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {AppName, TelemetryError} from '@deslop/runtime/shared/activity'
import {answered} from '@deslop/runtime/shared/spans'
import {DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

import {brokenSetOf, groupedSteps} from './shared.ts'

import {CompactLog, ToolAttributes} from '#search/contract.ts'
import {attributesFlat, compactLog, tenth} from '#search/results.ts'
import {Side, SpanId, SpanLocator, TraceId, appName, sideOf} from '#telemetry/contract.ts'
import type {TraceTree} from '#telemetry/contract.ts'
import type {SpanSaid} from '#telemetry/diagnostics.ts'
import {spanFailureText} from '#telemetry/failure.ts'
import {Telemetry, asTelemetryError} from '#telemetry/server.ts'
import {diagnosticText} from '#telemetry/shared.ts'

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

// How calls of one step ran beside each other.
export const CallOrder = Schema.Literals(['one after another', 'together'])

// One step of the run, equal ones as one: when it started, how long it took in all, why it failed, and a spanId to open.
class TimelineStep extends Schema.Class<TimelineStep, {readonly brand: unique symbol}>('scope/TimelineStep')({
	app: Schema.OptionFromOptionalKey(AppName),
	calls: Schema.OptionFromOptionalKey(Schema.Int),
	denied: Schema.OptionFromOptionalKey(Schema.Literal(true)),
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
	at: Schema.DateTimeUtcFromString,
	ended: Schema.OptionFromOptionalKey(Schema.Literals(['passed', 'failed', 'denied'])),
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
	description: `Where a run’s time went, in ms: equal steps are one row with their calls, the time they took in all and whether they ran one after another or together; A > B is a step that its child fills. Steps under 1% of the run are only counted in omitted. at is when it started, which offsetMs counts from; ended says failed when any step of its own broke, even one the route handled. Failed steps come with their error, the first with its logs; denied ones, refused a sign-in or a permission, with their error alone. A stream is not counted in the run’s length. Pass a timeline spanId (with that span's traceId as id when present) for its timing, failure text, attributes and first ${SPAN_LOGS} log lines; span.more says search_logs by trace reads further lines.`,
	failure: TelemetryError,
	parameters: TraceInput,
	success: TraceVerdict
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const traceAppTools = Toolkit.make(showTrace)

// What the model reads of a run: a single chronological timeline with errors and logs attached to the relevant spans.
export function verdictOf(
	tree: TraceTree,
	plan: ReturnType<typeof groupedSteps>,
	told: {
		// The whole messages and attributes of the steps that broke, by span.
		readonly diagnostics: Readonly<Record<string, SpanSaid>>
		readonly failureLogs: readonly CompactLog[]
		readonly opened: Option.Option<SpanDetail>
	}
) {
	const traceApp = Option.map(plan.outcome.root, span => appName(span.service))
	const traceSide = Option.flatMap(plan.outcome.root, span => sideOf(span.runtime))
	return TraceVerdict.make({
		app: traceApp,
		at: DateTime.addDuration(tree.start, plan.from),
		ended: plan.outcome.ended,
		id: tree.id,
		ms: tenth(plan.outcome.duration),
		omitted: Option.liftPredicate(plan.omitted, count => count > 0),
		route: Option.map(plan.outcome.root, span => diagnosticText(span.name)),
		span: told.opened,
		spans: plan.spans,
		startedBy: Option.map(plan.startedBy, span => ({name: diagnosticText(span.name), traceId: span.traceId})),
		timeline: Array.map(plan.rows, step => {
			const calls = Option.liftPredicate(step.calls, count => count > 1)
			const failure = Option.map(step.broken, span =>
				spanFailureText(span, Record.get(told.diagnostics, SpanLocator.key(span)))
			)
			return TimelineStep.make({
				app: Option.liftPredicate(appName(step.span.service), value => !Option.contains(traceApp, value)),
				calls,
				denied: pipe(
					step.broken,
					Option.filter(span => span.status === 'denied'),
					Option.as(true as const)
				),
				detail: Option.flatMap(failure, Struct.get('detail')),
				error: Option.map(failure, Struct.get('error')),
				logs: pipe(
					tree.failure,
					Option.filter(
						locator => SpanLocator.same(step.span, locator) && Array.isReadonlyArrayNonEmpty(told.failureLogs)
					),
					Option.map(() => Array.map(told.failureLogs, Struct.get('message')))
				),
				ms: tenth(step.ms),
				name: step.name,
				offsetMs: tenth(Duration.subtract(step.first.offsetMs, plan.from)),
				order: Option.as(calls, step.together ? ('together' as const) : ('one after another' as const)),
				side: Option.filter(sideOf(step.span.runtime), side => !Option.contains(traceSide, side)),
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
		function logsOf(span: SpanLocator, limit: number) {
			return Effect.map(telemetry.readLogs(span, limit), Struct.evolve({logs: Array.map(compactLog)}))
		}
		const spanDetail = Effect.fnUntraced(
			function* (tree: TraceTree, from: Duration.Duration, spanId: SpanId) {
				const span = yield* pipe(
					tree.spans,
					Array.findFirst(row => row.spanId === spanId && row.traceId === tree.id),
					Effect.fromOption
				)
				const locator = SpanLocator.of(span)
				const kept = yield* telemetry.readAttributes(locator)
				// A subscription whose connection dropped passed, and still says so.
				const said =
					span.status !== 'ok' ||
					HashSet.has(brokenSetOf(tree), SpanLocator.key(span)) ||
					(span.streamed && Option.isSome(kept.error))
				return SpanDetail.make({
					...(yield* logsOf(locator, SPAN_LOGS)),
					app: appName(span.service),
					attributes: Option.getOrElse(attributesFlat(kept.attributes, kept.name), () => ({})),
					error: said ? Option.some(spanFailureText(span, Option.some(kept)).error) : Option.none(),
					ms: Duration.toMillis(span.duration),
					name: diagnosticText(span.name),
					offsetMs: Duration.toMillis(Duration.subtract(span.offsetMs, from)),
					spanId,
					traceId: tree.id
				})
			},
			// Not in the trace, or deleted with it since the timeline was read.
			(detail, tree, _from, spanId) =>
				Effect.catchTag(detail, 'NoSuchElementError', () =>
					answered(
						TelemetryError.make({message: `Trace ${tree.id} has no span ${spanId}; take one from its timeline.`})
					)
				)
		)
		return traceAppTools.of({
			show_trace: Effect.fnUntraced(function* (input) {
				const tree = yield* telemetry.readTimeline(input.id, input.spanId)
				const plan = groupedSteps(tree)
				const opened = yield* Effect.transposeOption(
					Option.map(input.spanId, spanId => spanDetail(tree, plan.from, spanId))
				)
				const failure = yield* Effect.transposeOption(Option.map(tree.failure, span => logsOf(span, FAILURE_LOGS)))
				// Only the failures and refusals shown need their whole messages.
				const broken = Array.getSomes(Array.map(plan.rows, Struct.get('broken')))
				const kept = yield* Effect.forEach(
					broken,
					span => Effect.catchNoSuchElement(telemetry.readAttributes(SpanLocator.of(span))),
					{concurrency: 1}
				)
				return verdictOf(tree, plan, {
					diagnostics: pipe(broken, Array.map(SpanLocator.key), Array.zip(kept), Record.fromEntries, Record.getSomes),
					failureLogs: Option.match(failure, {onNone: () => [], onSome: Struct.get('logs')}),
					opened
				})
			}, asTelemetryError)
		})
	})
)
