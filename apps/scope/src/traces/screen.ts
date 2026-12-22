import {
	DateTime,
	Predicate,
	Array,
	HashSet,
	Duration,
	Equal,
	Function,
	Number,
	Option,
	Record,
	Schema,
	String,
	Struct,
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
	noneWithin
} from '@deslop/components/format'
import type {Tone} from '@deslop/components/tokens'

import {keptNotice} from '#reads'

import {SIDES} from '#operations/screen.ts'
import type {TraceRow} from '#search/contract.ts'
import {DiagnosticQuery, OperationTrace, SpanLocator, TraceId, appName, sideOf} from '#telemetry/contract.ts'
import type {DiagnosticRead, Side, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {
	changePage,
	diagnosticOf,
	diagnosticSubscriptions,
	DiagnosticStates,
	DiagnosticUpdate,
	recordDiagnostic
} from '#telemetry/screen.ts'
import {brokenSpans, causeOf, failureMessage} from '#telemetry/shared.ts'

// What a trace's panes say in place of rows, the same on the web and the iPhone.
export const TRACE_WORDS = {
	noRuns: (range: string) => noneWithin('runs', range),
	runGone: 'Scope no longer keeps this run',
	spanMissing: 'This span is no longer available'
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

// Mark the failure at its origin, not on wrappers propagating the same error; and where the trace itself broke, though one joined under it failed too.
export function spanStates(spans: readonly TraceSpan[], failure = Option.none<SpanLocator>()) {
	const broken = brokenSpans(spans)
	return (span: TraceSpan) => {
		if (HashSet.has(broken, SpanLocator.key(span)) || Option.exists(failure, found => SpanLocator.same(span, found))) {
			return 'failed' as const
		}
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
	// What tells this run apart besides when it ran and how long it took: why it failed, else its own label when it differs from the route's name, then its age.
	const line = Option.match(trace.failure, {
		onNone: () =>
			Array.join(
				[...Option.toArray(Option.filter(trace.label, label => !Option.contains(operation, label))), age],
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

// One trace clock for all services. Keep the server's parent-first walk intact,
// including parallel work, instant events and children of linked traces.
export function timelineOf(
	spans: readonly TraceSpan[],
	duration: Duration.Duration,
	failure = Option.none<SpanLocator>()
) {
	const end = Duration.toMillis(duration)
	const stateOf = spanStates(spans, failure)
	return Array.map(spans, span => {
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
	})
}

// One step of a run on its timeline.
export type TimelineRow = ReturnType<typeof timelineOf>[number]

// What the run a trace is read for came to: when it started, how long it took, and why it failed in the words its route's row uses. A trace can be drawn with others joined to it by links, so only its own spans count, as they do for the row.
export function outcomeOf(trace: TraceTree) {
	const own = Array.filter(trace.spans, span => span.traceId === trace.id)
	function ownAt(locator: Option.Option<SpanLocator>) {
		return Option.flatMap(locator, found => Array.findFirst(own, span => SpanLocator.same(span, found)))
	}
	const root = Option.orElse(ownAt(trace.root), () => Array.head(own))
	const from = Option.match(root, {onNone: () => Duration.zero, onSome: Struct.get('offsetMs')})
	const duration = pipe(
		own,
		Array.reduce(Duration.zero, (end, span) => Duration.max(end, Duration.sum(span.offsetMs, span.durationMs))),
		Duration.subtract(from)
	)
	const failed = ownAt(trace.failure)
	return {
		duration,
		failed,
		line: Option.match(failed, {
			onNone: () => `${SPAN_STATES.passed.label} in ${durationOf(duration)}`,
			onSome: span => causeOf({error: failureMessage(span), span: span.name})
		}),
		root,
		start: DateTime.addDuration(trace.start, from)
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

function initialSpans(props: {readonly pinned: Option.Option<SpanLocator>}) {
	return Option.match(props.pinned, {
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

function spanPage(model: OpenSpans, id: Option.Option<TraceId>, key: string) {
	return pipe(
		model,
		Record.get(key),
		Option.flatMap(row => spanReads(id, row).span)
	)
}

export const TraceDisclosures = Component.define({
	message: DisclosureMessage,
	model: OpenSpans,
	name: 'ScopeSpanDetails',
	props: Schema.Struct({id: Schema.Option(TraceId), pinned: Schema.Option(SpanLocator)}),
	restore: false
}).make({
	init: $ => initialSpans($.props),
	onPropsChange: (props, previous) => {
		if (!Equal.equals(props.id, previous.id) || !Equal.equals(props.pinned, previous.pinned)) {
			return DisclosureMessage.Reset()
		}
		return undefined
	},
	parts: (p, model) => ({
		more: p.part((el, event: string, key: string) => el.on(event, DisclosureMessage.More({key}))),
		notice: pipe(
			Record.values(model),
			Array.map(row => Option.map(spanReads(p.props.id, row).span, page => keptNotice(page.result))),
			Array.getSomes,
			Array.findFirst(Predicate.isNotUndefined),
			Option.getOrUndefined
		),
		page: (key: string) =>
			pipe(
				spanPage(model, p.props.id, key),
				// Commit the first expansion and log relocation together. Pagination keeps earlier rows visible.
				Option.filter(page => !AsyncResult.isInitial(page.result) || Array.isReadonlyArrayNonEmpty(page.history)),
				Option.getOrUndefined
			),
		pending: (key: string) =>
			Option.exists(
				spanPage(model, p.props.id, key),
				page => Array.isReadonlyArrayEmpty(page.history) && AsyncResult.isInitial(page.result)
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
		Reset: $ => $.set(initialSpans($.props)),
		Toggle: ($, message) => $.set(toggleSpan($.model, message.locator))
	}
})

export type Disclosures = Component.Headless.Parts<typeof TraceDisclosures>
