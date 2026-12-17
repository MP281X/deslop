import type {DateTime} from 'effect'
import {Predicate, Array, HashSet, Duration, Equal, Function, Number, Option, Record, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, UiSchema} from 'effect/ui'

import {
	inZone,
	Figure,
	STATUS,
	agoOf,
	countOf,
	durationFigure,
	durationOf,
	figureText,
	fractionFormat,
	rangeLabel,
	shortHash
} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {Tone} from '@deslop/components/tokens'

import {keptNotice, type ScopeReadFailure} from '#reads'

import {SIDES} from '#operations/screen.ts'
import {SpanLocator, TraceId, TraceRead, appName, sideOf} from '#telemetry/contract.ts'
import type {OperationTrace, Side, TraceSpan} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {
	changePage,
	diagnosticOf,
	diagnosticSubscriptions,
	DiagnosticStates,
	DiagnosticUpdate,
	logRows,
	recordDiagnostic
} from '#telemetry/screen.ts'
import {brokenSpans} from '#telemetry/shared.ts'

// Milliseconds in each unit a duration reads in.
const UNIT_FACTORS: Record<string, number> = {h: 3_600_000, min: 60_000, s: 1000}

// What a trace's panes say in place of rows, the same on the web and the iPhone.
export const TRACE_WORDS = {
	live: 'Live',
	noRuns: (range: string) => `No runs in the last ${rangeLabel(range)}`,
	noRunsHour: 'No runs this hour',
	noSpans: 'No spans recorded',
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

// A trace's summary never includes diagnostics. Those belong to its expanded spans.
export function runRow(trace: OperationTrace, now: DateTime.Utc, operation: Option.Option<string>) {
	const state = Option.isSome(trace.failure) ? SPAN_STATES.failed : SPAN_STATES.passed
	const title =
		Option.getOrUndefined(trace.failure)?.span ??
		Option.getOrUndefined(trace.label) ??
		Option.getOrUndefined(operation) ??
		shortHash(trace.id)
	const age = agoOf(trace.start, now)
	const duration = durationOf(trace.duration)
	return {
		age,
		// What tells this run apart besides when it ran and how long it took: the span that failed and why, else its own label when it differs from the operation's name.
		detail: Option.match(trace.failure, {
			onNone: () =>
				pipe(
					trace.label,
					Option.filter(label => !Option.contains(operation, label)),
					Option.getOrElse(Function.constant(''))
				),
			onSome: failure => Array.join([failure.span, ...Option.toArray(failure.error)], ' · ')
		}),
		duration,
		figure: durationFigure(trace.duration),
		id: trace.id,
		label: Array.join([state.label, title, age, duration], ', '),
		ms: Duration.toMillis(trace.duration),
		// When it started, which orders a list newest first.
		start: trace.start,
		state,
		title
	}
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
	const count = result.trace.spans.length + result.trace.omitted
	return {
		chart: timelineOf(result.trace.spans, result.trace.durationMs, inZone(result.trace.start, 'minute')),
		count: countOf(count, 'span', 'spans'),
		logs: logRows(options.diagnostics.trace),
		page: result.page,
		pages: result.pages,
		state: 'ready' as const,
		traceId: active.id
	}
}

// How the chosen operation's pane stands: its trace still on its way, or failed to load.
export function detailReadOf(
	detail: ReturnType<typeof detailOf>,
	overview: {listRead: PaneRead; opened: boolean; stale: boolean; traceRead: PaneRead}
) {
	if (detail.state === 'unavailable') {
		if (overview.stale) return PaneRead.Failed({message: 'Waiting for a connection to load traces', retry: false})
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
	More: {key: Schema.String},
	Reset: {},
	Toggle: {locator: SpanLocator}
})

export type OpenSpans = typeof OpenSpans.Type
export const OpenSpans = Schema.Record(
	Schema.String,
	Schema.Struct({diagnostics: DiagnosticStates, locator: SpanLocator})
)

export function toggleSpan(spans: OpenSpans, locator: SpanLocator) {
	const key = SpanLocator.key(locator)
	if (Record.has(spans, key)) return Record.remove(spans, key)
	return Record.set(spans, key, {diagnostics: {span: Option.none(), trace: Option.none()}, locator})
}

function initialSpans(pinned: Option.Option<SpanLocator>) {
	return Option.match(pinned, {
		onNone: () => Record.empty<string, OpenSpans[string]>(),
		onSome: locator => toggleSpan({}, locator)
	})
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
	props: Schema.Struct({id: Schema.Option(TraceId), pinned: Schema.Option(SpanLocator)}),
	restore: false
}).make({
	init: $ => initialSpans($.props.pinned),
	onPropsChange: (props, previous) =>
		Equal.equals(props.id, previous.id) && Equal.equals(props.pinned, previous.pinned)
			? undefined
			: DisclosureMessage.Reset(),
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
		toggle: p.part((el, event: string, locator: SpanLocator) => el.on(event, DisclosureMessage.Toggle({locator})))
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
		More: ($, message) =>
			updateSpan($.model, message.key, row => changePage(row.diagnostics, spanReads($.props.id, row), {scope: 'span'})),
		Reset: $ => $.set(initialSpans($.props.pinned)),
		Toggle: ($, message) => $.set(toggleSpan($.model, message.locator))
	}
})

export type Disclosures = Component.Headless.Parts<typeof TraceDisclosures>
