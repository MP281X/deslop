import {
	Predicate,
	Array,
	DateTime,
	Order,
	HashSet,
	Duration,
	Equal,
	Function,
	Number,
	Option,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, UiSchema} from 'effect/ui'

import {
	inZone,
	Figure,
	STATUS,
	agoOf,
	durationFigure,
	durationOf,
	figureText,
	fractionFormat,
	noneOf,
	noneWithin,
	rangeLabel
} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {Tone} from '@deslop/components/tokens'

import {keptNotice, type ScopeReadFailure} from '#reads'

import {appTitle} from '#activity/shared.ts'
import {SIDES} from '#operations/screen.ts'
import type {TraceRow} from '#search/contract.ts'
import {DiagnosticQuery, OperationTrace, SpanLocator, TraceId, TraceRead, appName, sideOf} from '#telemetry/contract.ts'
import type {DiagnosticRead, Side, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {
	causeOf,
	changePage,
	diagnosticOf,
	diagnosticSubscriptions,
	DiagnosticStates,
	DiagnosticUpdate,
	logRows,
	recordDiagnostic
} from '#telemetry/screen.ts'
import {brokenSpans, slowestSpan} from '#telemetry/shared.ts'

// Milliseconds in each unit a duration reads in.
const UNIT_FACTORS: Record<string, number> = {h: 3_600_000, min: 60_000, s: 1000}

// What a trace's panes say in place of rows, the same on the web and the iPhone.
export const TRACE_WORDS = {
	noRuns: (range: string) => noneWithin('runs', rangeLabel(range)),
	noSpans: noneOf('spans'),
	spanMissing: 'This span is no longer available',
	traceLogs: 'Trace logs'
} as const

export type SpanState = typeof SpanState.Type
export const SpanState = Schema.Literals(['failed', 'denied', 'passed', 'propagated'])

// A span's state as every surface marks it, with the word and tone it takes.
export const SPAN_STATES = {
	denied: {label: 'Denied', tone: 'warning'},
	failed: {label: STATUS.failed, tone: 'error'},
	passed: {label: 'Passed', tone: 'healthy'},
	propagated: {label: 'Child failed', tone: 'inactive'}
} as const satisfies Record<SpanState, {readonly label: string; readonly tone: Tone}>

// Mark the failure at its origin, not on wrappers propagating the same error.
export function spanStates(spans: readonly TraceSpan[]) {
	const broken = brokenSpans(spans)
	return (span: TraceSpan) => {
		if (HashSet.has(broken, SpanLocator.key(span))) return 'failed' as const
		if (span.status === 'failed') return 'propagated' as const
		return span.status === 'denied' ? ('denied' as const) : ('passed' as const)
	}
}

// A run as every list of runs draws it: when it started, its state word and why when it failed, else how long ago, and how long it took. A run's summary never includes diagnostics: those belong to its expanded spans.
export function runRow(trace: OperationTrace, now: DateTime.Utc, operation: Option.Option<string>) {
	const state = Option.isSome(trace.failure) ? SPAN_STATES.failed : SPAN_STATES.passed
	const age = agoOf(trace.start, now)
	const duration = durationOf(trace.duration)
	const title = inZone(trace.start, 'second')
	// What tells this run apart besides when it ran and how long it took: why it failed, else its own label when it differs from the route's name, then where it spent its time, else its age.
	const line = Option.match(trace.failure, {
		onNone: () =>
			Array.join(
				[
					...Option.toArray(Option.filter(trace.label, label => !Option.contains(operation, label))),
					Option.match(trace.slowest, {
						onNone: () => age,
						onSome: span => `slowest ${span.name} ${durationOf(span.durationMs)}`
					})
				],
				' · '
			),
		onSome: failure => `${state.label} · ${causeOf(failure)}`
	})
	return {
		duration,
		figure: durationFigure(trace.duration),
		id: trace.id,
		label: Array.join([title, line, duration], ', '),
		line,
		ms: Duration.toMillis(trace.duration),
		// When it started, which orders a list newest first.
		start: trace.start,
		state,
		title
	}
}

// Failed runs first, the newest first among them, then the rest the slowest first.
const RUN_ORDER = Order.make<OperationTrace>((left, right) => {
	const failed = Option.isSome(left.failure)
	if (failed !== Option.isSome(right.failure)) return failed ? -1 : 1
	return failed ? DateTime.Order(right.start, left.start) : Duration.Order(right.duration, left.duration)
})

// A route's runs, the failed ones first and newest first among them, then the slowest first: what a look is for leads.
export function runsOf(traces: readonly OperationTrace[], now: DateTime.Utc, operation: Option.Option<string>) {
	return pipe(
		traces,
		Array.sort(RUN_ORDER),
		Array.map(trace => runRow(trace, now, operation))
	)
}

// search_traces' rows as an operation's runs: each names the span that failed and why, else its operation, with its start and length.
export function foundRuns(rows: readonly TraceRow[], now: DateTime.Utc) {
	return Array.map(rows, row =>
		runRow(
			OperationTrace.make({
				duration: row.ms,
				// A row's failure reads `span: why`, or the span alone.
				failure: Option.map(row.failure, text =>
					pipe(
						text,
						String.indexOf(': '),
						Option.match({
							onNone: () => ({error: Option.none<string>(), span: text}),
							onSome: at => ({error: Option.some(String.slice(text, at + 2)), span: String.slice(text, 0, at)})
						})
					)
				),
				id: row.id,
				label: Option.some(row.operation),
				slowest: Option.none(),
				start: row.at
			}),
			now,
			Option.some(row.operation)
		)
	)
}

// Milliseconds to a tenth, as a trace measures a span; one too short to read as more than nothing says so.
function millisecondDigits(ms: number) {
	return ms > 0 && ms < 0.1 ? '<0.1' : fractionFormat.format(ms)
}

export function milliseconds(ms: number) {
	return figureText(Figure.make({prefix: '', slot: 'duration', unit: 'ms', value: millisecondDigits(ms)}))
}

// Closed rows announce state and timing. Only the expanded panel includes a diagnosis.
export function spanLabel(span: TraceSpan, state: SpanState, value: string, side: Option.Option<Side>) {
	const runtime = Option.match(side, {onNone: Function.constant(''), onSome: known => ` ${SIDES[known]}`})
	return `${span.name}, ${appName(span.service)}${runtime}, ${SPAN_STATES[state].label}, ${value} at ${milliseconds(Duration.toMillis(span.offsetMs))}`
}

// The ruler's unit and its figures.
export function unitOf(duration: Duration.Duration) {
	// The unit the trace's own duration reads in, so the ruler's last figure and the row's agree: `5 h` over `0 · 2.5 · 5 h`.
	const label = durationFigure(duration).unit
	const factor = UNIT_FACTORS[label] ?? 1
	return {label, show: label === 'ms' ? millisecondDigits : (ms: number) => fractionFormat.format(ms / factor)}
}

// One trace clock for all services. Keep the server's parent-first walk intact,
// including parallel work, instant events and children of linked traces.
export function timelineOf(spans: readonly TraceSpan[], duration: Duration.Duration, start: string) {
	const end = Duration.toMillis(duration)
	const unit = unitOf(duration)
	const stateOf = spanStates(spans)
	return {
		rows: Array.map(spans, span => {
			const state = stateOf(span)
			const value = durationOf(span.durationMs)
			return {
				depth: Number.min(span.depth, 5),
				fraction: end > 0 ? Duration.toMillis(span.durationMs) / end : 0,
				id: SpanLocator.key(span),
				label: spanLabel(span, state, value, sideOf(span.service, span.runtime)),
				left: end > 0 ? Duration.toMillis(span.offsetMs) / end : 0,
				span,
				state,
				value
			}
		}),
		start,
		ticks: Array.makeBy(5, index => (end === 0 && index > 0 ? '' : unit.show((end * index) / 4))),
		unit: unit.label
	}
}

// A trace's header on both platforms: its root operation's name, then the service it ran in, how long it took, how it ended, and where it spent its time.
export function traceHeading(trace: TraceTree) {
	const root = pipe(
		trace.spans,
		Array.findFirst(span => span.depth === 0),
		Option.orElse(() => Array.head(trace.spans)),
		Option.getOrUndefined
	)
	const failed = Option.isSome(trace.failure) || Array.some(trace.spans, span => span.status === 'failed')
	const settled = root?.status === 'denied' ? 'denied' : 'passed'
	const state = failed ? 'failed' : settled
	return {
		subtitle: Array.join(
			[
				...(failed ? [SPAN_STATES[state].label] : []),
				...(Predicate.isUndefined(root) ? [] : [appTitle(appName(root.service))]),
				durationOf(trace.durationMs),
				// A run that passed says where its time went; one that failed opens where it broke.
				...(failed
					? []
					: [
							SPAN_STATES[state].label,
							...Option.toArray(
								Option.map(slowestSpan(trace.spans), span => `slowest ${span.name} ${durationOf(span.durationMs)}`)
							)
						])
			],
			' · '
		),
		title: root?.name ?? 'Trace'
	}
}

// The span a run opens on: where it broke, else where it spent its time.
export function focusOf(trace: TraceTree) {
	return Option.orElse(trace.failure, () => Option.map(slowestSpan(trace.spans), SpanLocator.of))
}

// Paint the timeline while the independently keyed diagnostics catch up.
export function detailOf(options: {
	activeTrace: Option.Option<{id: TraceId}>
	diagnostics: DiagnosticSelection
	failed: boolean
	loading: boolean
	read: AsyncResult.AsyncResult<TraceRead, ScopeReadFailure>
	unavailable: boolean
}) {
	const active = Option.getOrUndefined(options.activeTrace)
	if (Predicate.isUndefined(active)) {
		if (options.loading) return {state: 'loading' as const}
		if (options.unavailable) return {state: 'unavailable' as const}
		return {state: 'empty' as const}
	}
	if (options.failed) return {state: 'problem' as const}
	const result = Option.getOrUndefined(AsyncResult.value(options.read))
	if (Predicate.isUndefined(result) || !TraceRead.isAnyOf(['Present'])(result)) return {state: 'loading' as const}
	return {
		chart: timelineOf(result.trace.spans, result.trace.durationMs, inZone(result.trace.start, 'minute')),
		// Where the trace broke, else where it spent its time, which opens already expanded.
		focus: focusOf(result.trace),
		heading: traceHeading(result.trace),
		logs: logRows(options.diagnostics.trace),
		page: result.page,
		pages: result.pages,
		state: 'ready' as const,
		traceId: active.id
	}
}

// One landed read of a trace's or a span's details, as the page holds it once its first page arrives.
export function landedPage(id: TraceId, span: Option.Option<SpanLocator>, read: DiagnosticRead) {
	const scope = diagnosticOf(id, span, Option.none()).scope
	return diagnosticOf(
		id,
		span,
		Option.some({
			earlier: [],
			history: [],
			scope,
			value: Option.some({
				key: DiagnosticQuery.make({after: Option.none(), id, span}),
				result: AsyncResult.success(read)
			})
		})
	)
}

// A trace read once, as its page draws it: its spans on one clock, its own logs and where it broke. An MCP view draws the page's trace from it.
export function landedTrace(trace: TraceTree, logs: DiagnosticRead) {
	return {
		chart: timelineOf(trace.spans, trace.durationMs, inZone(trace.start, 'minute')),
		focus: focusOf(trace),
		heading: traceHeading(trace),
		logs: logRows(Option.some(landedPage(trace.id, Option.none(), logs))),
		page: 0,
		pages: 1,
		state: 'ready' as const,
		traceId: trace.id
	}
}

// How the chosen operation's pane stands: its trace still on its way, or failed to load.
export function detailReadOf(
	detail: ReturnType<typeof detailOf>,
	overview: {listRead: PaneRead; opened: boolean; stale: boolean; traceRead: PaneRead}
) {
	if (detail.state === 'unavailable') {
		if (overview.stale) return PaneRead.Failed({message: 'Waiting for a connection to load traces'})
		return overview.opened ? overview.listRead : READY
	}
	if (detail.state === 'loading') return LOADING
	if (detail.state === 'problem') return overview.traceRead
	return READY
}

// A disclosure reads only its own span. The trace id scopes linked spans whose ids belong to another trace.
export type DisclosureMessage = typeof DisclosureMessage.Type
export const DisclosureMessage = UiSchema.TaggedEnum({
	Diagnostic: DiagnosticUpdate.fields,
	// Where the trace broke or spent its time, once its read names it: opened unless the reader already chose.
	Focus: {locator: SpanLocator},
	More: {key: Schema.String},
	Reset: {},
	Toggle: {locator: SpanLocator}
})

export type OpenSpans = typeof OpenSpans.Type
export const OpenSpans = Schema.Record(
	Schema.String,
	// `itself` for the span a trace opens on by itself, which the trace waits for; `reader` for one the reader opened.
	Schema.Struct({diagnostics: DiagnosticStates, locator: SpanLocator, opened: Schema.Literals(['itself', 'reader'])})
)

export function toggleSpan(spans: OpenSpans, locator: SpanLocator, opened: OpenSpans[string]['opened'] = 'reader') {
	const key = SpanLocator.key(locator)
	if (Record.has(spans, key)) return Record.remove(spans, key)
	return Record.set(spans, key, {diagnostics: {span: Option.none(), trace: Option.none()}, locator, opened})
}

// A pinned span opens expanded, else the span where the trace broke or spent its time.
function initialSpans(props: {
	readonly focus: Option.Option<SpanLocator>
	readonly pinned: Option.Option<SpanLocator>
}) {
	return pipe(
		props.pinned,
		Option.orElse(() => props.focus),
		Option.match({
			onNone: () => Record.empty<string, OpenSpans[string]>(),
			onSome: locator => toggleSpan({}, locator, 'itself')
		})
	)
}

function spanReads(id: Option.Option<TraceId>, row: OpenSpans[string]) {
	return {
		span: Option.map(id, trace => diagnosticOf(trace, Option.some(row.locator), row.diagnostics.span)),
		trace: Option.none()
	} satisfies DiagnosticSelection
}

function updateSpan(
	spans: OpenSpans,
	key: string,
	update: (row: OpenSpans[string]) => Option.Option<DiagnosticStates>
) {
	const row = spans[key]
	if (Predicate.isUndefined(row)) return spans
	return Option.match(update(row), {
		onNone: () => spans,
		onSome: diagnostics => Record.set(spans, key, {...row, diagnostics})
	})
}

export const TraceDisclosures = Component.define({
	message: DisclosureMessage,
	model: OpenSpans,
	name: 'ScopeSpanDetails',
	// `focus` is where the trace broke or spent its time, which opens expanded when nothing is pinned; none keeps every span closed.
	props: Schema.Struct({
		focus: Schema.Option(SpanLocator),
		id: Schema.Option(TraceId),
		pinned: Schema.Option(SpanLocator)
	}),
	restore: false
}).make({
	init: $ => initialSpans($.props),
	onPropsChange: (props, previous) => {
		if (!Equal.equals(props.id, previous.id) || !Equal.equals(props.pinned, previous.pinned)) {
			return DisclosureMessage.Reset()
		}
		// The trace's read lands after its id: its focus opens then, and a later read naming the same one leaves the reader's choice alone.
		if (Option.isNone(props.pinned) && !Equal.equals(props.focus, previous.focus)) {
			return Option.getOrUndefined(Option.map(props.focus, locator => DisclosureMessage.Focus({locator})))
		}
		return undefined
	},
	parts: (p, model) => ({
		more: p.part((el, event: string, key: string) => el.on(event, DisclosureMessage.More({key}))),
		notice: pipe(
			Record.values(model),
			Array.map(row => Option.map(spanReads(p.props.id, row).span, page => keptNotice(page.result, 'span details'))),
			Array.getSomes,
			Array.findFirst(Predicate.isNotUndefined),
			Option.getOrUndefined
		),
		page: (key: string) =>
			pipe(
				Record.get(model, key),
				Option.flatMap(row => spanReads(p.props.id, row).span),
				Option.getOrUndefined
			),
		toggle: p.part((el, event: string, locator: SpanLocator) => el.on(event, DisclosureMessage.Toggle({locator}))),
		// The span the trace opened on by itself has not read its first page yet: the trace waits, so what it holds never pushes the rest down as it lands.
		waiting: Array.some(
			Record.values(model),
			row =>
				row.opened === 'itself' &&
				Option.exists(spanReads(p.props.id, row).span, page => AsyncResult.isInitial(page.result))
		)
	}),
	subscriptions: $ =>
		Array.flatMap(Record.values($.model), row =>
			diagnosticSubscriptions(spanReads($.props.id, row), DisclosureMessage.Diagnostic)
		),
	update: {
		Diagnostic: ($, message) =>
			Option.match(message.key.span, {
				onNone: () => $.model,
				onSome: locator =>
					updateSpan($.model, SpanLocator.key(locator), row =>
						recordDiagnostic(row.diagnostics, spanReads($.props.id, row), message)
					)
			}),
		Focus: ($, message) =>
			Record.has($.model, SpanLocator.key(message.locator))
				? $.model
				: $.set(toggleSpan($.model, message.locator, 'itself')),
		More: ($, message) =>
			updateSpan($.model, message.key, row => changePage(row.diagnostics, spanReads($.props.id, row), {scope: 'span'})),
		Reset: $ => $.set(initialSpans($.props)),
		Toggle: ($, message) => $.set(toggleSpan($.model, message.locator))
	}
})

export type Disclosures = Component.Headless.Parts<typeof TraceDisclosures>
