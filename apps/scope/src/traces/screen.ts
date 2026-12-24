import {
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {
	Figure,
	STATUS,
	agoOf,
	durationFigure,
	durationOf,
	figureText,
	fractionFormat,
	inZone
} from '@deslop/components/format'
import type {Tone} from '@deslop/components/tokens'

import {SIDES} from '#list/screen.ts'
import type {TraceRow} from '#search/contract.ts'
import {OperationTrace, SpanLocator, appName, sideOf} from '#telemetry/contract.ts'
import type {Side, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import {brokenSpans, causeOf, failureMessage} from '#telemetry/shared.ts'
import {lengthOf, workOf} from '#telemetry/tree.ts'

// How many steps of a run are shown before the rest are only counted.
const STEPS_SHOWN = 8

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
export function runRow(trace: OperationTrace, now: DateTime.Utc) {
	const state = Option.isSome(trace.failure) ? SPAN_STATES.failed : SPAN_STATES.passed
	const duration = durationOf(trace.duration)
	const title = inZone(trace.start, 'second')
	// What tells this run apart besides when it ran and how long it took: why it failed, else its age.
	const line = Option.match(trace.failure, {
		onNone: () => agoOf(trace.start, now),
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
				start: row.at
			}),
			now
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
		const left = end > 0 ? Number.min(Duration.toMillis(span.offsetMs) / end, 1) : 0
		return {
			depth: Number.min(span.depth, 5),
			// A subscription goes on past the end of the run.
			fraction: end > 0 ? Number.min(Duration.toMillis(span.durationMs) / end, 1 - left) : 0,
			id: SpanLocator.key(span),
			label: spanLabel(span, state, value, sideOf(span.service, span.runtime)),
			left,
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
	const ended = Option.match(root, {
		onNone: () => Duration.zero,
		onSome: span => Duration.sum(span.offsetMs, span.durationMs)
	})
	// What was under way when the run itself ended, as its row counts it.
	const duration = lengthOf(
		Array.filter(workOf(own), span => Duration.isLessThanOrEqualTo(span.offsetMs, ended)),
		from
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

// The steps of a run that explain it: the ones asked for, where it broke with what led there, then the longest, in the order they ran.
export function stepsOf(
	rows: readonly TimelineRow[],
	options: {
		// The steps that always show: the run's own first, the one that failed it and the one asked for.
		readonly kept: readonly SpanLocator[]
		// How many the server left out of a run too long to send whole.
		readonly omitted: number
	}
) {
	if (rows.length + options.omitted <= Number.increment(STEPS_SHOWN)) return {hidden: options.omitted, rows}
	const byId = Record.fromIterableBy(rows, Struct.get('id'))
	const kept = [
		...Array.take(rows, 1),
		...Array.getSomes(Array.map(options.kept, step => Record.get(byId, SpanLocator.key(step)))),
		...pipe(
			rows,
			Array.filter(row => row.state === 'failed'),
			Array.take(2)
		)
	]
	const shown = pipe(
		[
			...kept,
			// What led to each, the nearest first: a deep one shows what it ran in before what started it all.
			...Array.flatMap(kept, step =>
				Array.unfold(step.span, span =>
					pipe(
						span.parent,
						Option.flatMap(parent => Record.get(byId, SpanLocator.key(parent))),
						Option.map(parent => Tuple.make(parent, parent.span))
					)
				)
			),
			...Array.sort(
				rows,
				pipe(
					Order.Boolean,
					Order.mapInput((row: TimelineRow) => row.span.streamed),
					Order.combine(Order.mapInput(Order.flip(Duration.Order), (row: TimelineRow) => row.span.durationMs))
				)
			)
		],
		Array.map(Struct.get('id')),
		Array.dedupe,
		Array.take(STEPS_SHOWN),
		HashSet.fromIterable
	)
	return {
		hidden: rows.length - HashSet.size(shown) + options.omitted,
		rows: Array.filter(rows, row => HashSet.has(shown, row.id))
	}
}
