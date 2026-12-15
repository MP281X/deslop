import type {DateTime} from 'effect'
import {
	Predicate,
	Array,
	HashSet,
	Duration,
	Function,
	MutableList,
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

import {AsyncResult} from 'effect/reactivity'

import {
	ageOf,
	Figure,
	agoOf,
	countFormat,
	countOf,
	durationFigure,
	durationOf,
	figureText,
	fractionFormat,
	shortHash
} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import type {RowData} from '@deslop/components/row'
import type {Tone} from '@deslop/components/tokens'

import type {ScopeReadFailure} from '#reads'

import {problemDot} from '#operations/screen.ts'
import {DiagnosticRead, Side, SpanLocator, TraceRead, TraceSpan, appName, sideOf} from '#telemetry/contract.ts'
import type {OperationTrace, TraceId, TraceTree} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {failureOf, logRows, spanOf, spanDetail} from '#telemetry/screen.ts'
import {diagnosis} from '#telemetry/shared.ts'

const SIDE = {mobile: 'iPhone', server: 'Server', web: 'Web'}

// Where a failure began: each failed span with no failed child, as Effect marks every span a failure passes through as failed.
export function brokenSpans(spans: readonly TraceSpan[]) {
	const failed = Array.filter(spans, span => span.status === 'failed')
	const parents = HashSet.fromIterable(
		Array.flatMap(failed, span => Option.toArray(Option.map(span.parent, SpanLocator.key)))
	)
	return pipe(
		failed,
		Array.map(SpanLocator.key),
		Array.filter(key => !HashSet.has(parents, key)),
		HashSet.fromIterable
	)
}

export type SpanState = typeof SpanState.Type
export const SpanState = Schema.Literals(['failed', 'denied', 'passed'])

// A span's state as every surface marks it, with the word and tone it takes.
export const SPAN_STATES = {
	denied: {label: 'Denied', tone: 'warning'},
	failed: {label: 'Failed', tone: 'error'},
	passed: {label: 'Passed', tone: 'healthy'}
} as const satisfies Record<SpanState, {readonly label: string; readonly tone: Tone}>

// Each span's one state on web, MCP and iPhone: failed where a failure began and on a failed trace's root, denied where only a sign-in was missing, and passed otherwise, the spans a failure only passed through included.
export function spanStates(spans: readonly TraceSpan[]) {
	const broken = brokenSpans(spans)
	const failed = HashSet.size(broken) > 0
	return (span: TraceSpan) => {
		if (HashSet.has(broken, SpanLocator.key(span)) || (failed && span.depth === 0)) return 'failed' as const
		return span.status === 'denied' ? ('denied' as const) : ('passed' as const)
	}
}

// A span's own failure beside its trace's: where the span did not pass and its failure says what the trace's failure line does not.
export function ownFailure(trace: TraceTree, span: TraceSpan) {
	const line = pipe(
		trace.failure,
		Option.flatMap(locator => Array.findFirst(trace.spans, found => SpanLocator.same(found, locator))),
		Option.map(failureOf)
	)
	return pipe(
		Option.some(span),
		Option.filter(found => spanStates(trace.spans)(found) !== 'passed' && Option.isSome(diagnosis(found))),
		Option.map(failureOf),
		Option.filter(own => !Option.exists(line, said => said.code === own.code && said.text === own.text))
	)
}

// A run's row: its age leads, the duration closes the line and a failed run names its failing span beneath; a run that did not fail has no line.
export function runRow(trace: OperationTrace, now: DateTime.Utc) {
	const reason = Option.map(trace.failure, failure => `Failed in ${failure.span}`)
	return {
		...({
			id: `trace:${trace.id}`,
			line: Option.getOrElse(reason, Function.constant('')),
			overline: Option.none(),
			problem: problemDot(Option.getOrElse(reason, Function.constant('')), {failed: Option.isSome(reason)}),
			summary: Option.none(),
			title: agoOf(trace.start, now),
			trailing: Option.some(durationOf(trace.duration))
		} satisfies RowData<`trace:${TraceId}`>),
		// For the web's slowest runs: the span a failed run broke in, its duration drawn as a bar and said with its unit dimmed.
		duration: trace.duration,
		failedIn: Option.map(trace.failure, Struct.get('span')),
		figure: durationFigure(trace.duration)
	}
}

export type Chart = {
	active: Option.Option<string>
	duration: Duration.Duration
	spans: readonly TraceSpan[]
	width: number
}

// Paint the timeline while the independently keyed diagnostics catch up.
export function detailOf(options: {
	activeTrace: Option.Option<{id: TraceId; summary: Option.Option<OperationTrace>}>
	chartWidth: number
	diagnostics: DiagnosticSelection
	failed: boolean
	loading: boolean
	now: DateTime.Utc
	operation: Option.Option<string>
	pickedSpan: Option.Option<SpanLocator>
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
	const trace = result.trace
	const root = Array.findFirst(trace.spans, span => span.depth === 0)
	const focus = spanOf(trace, options.pickedSpan)
	const spanRead = Option.map(options.diagnostics.span, Struct.get('result'))
	const selected = Option.flatMap(focus, locator =>
		Array.findFirst(trace.spans, span => SpanLocator.same(span, locator))
	)
	const attributes = Option.flatMap(options.diagnostics.span, Struct.get('attributes'))
	// The trace's name: the source's own number when it has one, else the id's short form.
	const label = pipe(
		active.summary,
		Option.flatMap(Struct.get('label')),
		Option.getOrElse(() => shortHash(active.id))
	)
	const start = Option.match(active.summary, {onNone: () => trace.start, onSome: summary => summary.start})

	return {
		chart: {
			active: Option.map(focus, SpanLocator.key),
			duration: trace.durationMs,
			spans: trace.spans,
			width: options.chartWidth
		} satisfies Chart,
		// The trace's name, its age and how many spans it kept, such as `8a24724 · 1 h ago · 36 spans`.
		facts: pipe(
			[label, agoOf(start, options.now), countOf(trace.spans.length, 'span', 'spans')],
			Array.filter(String.isNonEmpty),
			Array.join(' · ')
		),
		// Why the trace failed, from the span where it broke.
		failure: pipe(
			trace.failure,
			Option.flatMap(locator => Array.findFirst(trace.spans, span => SpanLocator.same(span, locator))),
			Option.map(failureOf)
		),
		line: pipe(
			[label, ageOf(start, options.now), durationOf(trace.durationMs)],
			Array.filter(String.isNonEmpty),
			Array.join(' · ')
		),
		logs: logRows(options.diagnostics.trace),
		span: Option.map(selected, span =>
			spanDetail(
				span,
				Option.getOrElse(attributes, () => ({}))
			)
		),
		// The picked span's own failure, where the trace's failure line does not already say it.
		spanFailure: Option.flatMap(selected, span => ownFailure(trace, span)),
		spanLogs: logRows(options.diagnostics.span),
		spanMissing: Option.exists(spanRead, read =>
			Option.exists(AsyncResult.value(read), DiagnosticRead.isAnyOf(['Missing']))
		),
		state: 'ready' as const,
		title: pipe(
			options.operation,
			Option.orElse(() => Option.map(root, Struct.get('name'))),
			Option.getOrElse(Function.constant(label))
		)
	}
}

// How the chosen operation's pane stands: its trace still on its way, or failed to load.
export function detailReadOf(
	detail: ReturnType<typeof detailOf>,
	overview: {listRead: PaneRead; opened: boolean; stale: boolean}
) {
	if (detail.state === 'unavailable') {
		if (overview.stale) return PaneRead.Failed({message: 'Connect to Load Traces', retry: overview.opened})
		return overview.opened ? overview.listRead : READY
	}
	if (detail.state === 'loading') return LOADING
	if (detail.state === 'problem') return PaneRead.Failed({message: 'Couldn’t Load This Trace', retry: true})
	return READY
}

// Milliseconds to a tenth, as a trace measures a span; one too short to read as more than nothing says so.
function millisecondDigits(ms: number) {
	return ms > 0 && ms < 0.1 ? '<0.1' : fractionFormat.format(ms)
}

// A figure in a waterfall's unit, its digits and unit joined by the shared figure form.
function inUnit(digits: string, unit: string) {
	return figureText(Figure.make({prefix: '', slot: 'duration', unit, value: digits}))
}

export function milliseconds(ms: number) {
	return inUnit(millisecondDigits(ms), 'ms')
}

// What a screen reader says for a span: its name, app, runtime, duration and start, then its state when it is not passed, with why.
export function spanLabel(span: TraceSpan, state: SpanState, value: string, side: Option.Option<Side>) {
	const runtime = Option.match(side, {onNone: Function.constant(''), onSome: known => ` ${SIDE[known]}`})
	const word = String.toLowerCase(SPAN_STATES[state].label)
	const reason =
		state === 'passed'
			? ''
			: Option.match(diagnosis(span), {onNone: () => `, ${word}`, onSome: message => `, ${word}: ${message}`})
	return `${span.name}, ${appName(span.service)}${runtime}, ${value} at ${milliseconds(Duration.toMillis(span.offsetMs))}${reason}`
}

export function resize(payload: unknown) {
	if (!Predicate.hasProperty(payload, 'onGeometryChange')) return Option.none<number>()
	if (Predicate.hasProperty(payload.onGeometryChange, 'width') && Predicate.isNumber(payload.onGeometryChange.width)) {
		return Option.some(payload.onGeometryChange.width)
	}
	return Option.none<number>()
}

export type Range = {end: number; start: number}

// Where a span's bar sits along its row, as fractions of the row's window.
export class Track extends Schema.Class<Track, {readonly brand: unique symbol}>('scope/Track')({
	left: Schema.Finite,
	width: Schema.Finite
}) {
	// A range's bar within a window; an empty window draws nothing.
	static readonly within = (range: Range, window: Range) => {
		const length = window.end - window.start
		if (length <= 0) return Track.make({left: 0, width: 0})
		return Track.make({left: (range.start - window.start) / length, width: (range.end - range.start) / length})
	}
}

export type RowKey = typeof RowKey.Type
// The key the waterfall draws a row by, and a span's row by its span's key.
export const RowKey = Schema.String.pipe(Schema.brand('RowKey'))

export type TimelineRow = typeof TimelineRow.Type
export const TimelineRow = Schema.TaggedUnion({
	Heading: {id: RowKey, label: Schema.String},
	Scale: {end: Schema.Finite, id: RowKey, start: Schema.Finite},
	Track: {
		app: Schema.String,
		id: RowKey,
		label: Schema.String,
		ms: Schema.Finite,
		side: Schema.OptionFromUndefinedOr(Side),
		span: Schema.OptionFromUndefinedOr(TraceSpan),
		tracks: Schema.Array(Track)
	}
})

function rangeOf(span: TraceSpan) {
	const start = Duration.toMillis(span.offsetMs)
	return {end: start + Duration.toMillis(span.durationMs), start}
}

// Choose a unit that keeps at least ten steps on the ruler. A nine-hour run reads in minutes.
export function unitOf(duration: Duration.Duration) {
	const total = Duration.toMillis(duration)
	return pipe(
		[
			{factor: 3_600_000, label: 'h'},
			{factor: 60_000, label: 'min'},
			{factor: 1000, label: 's'}
		] as const,
		Array.findFirst(unit => total > 10 * unit.factor),
		Option.match({
			// A ruler's figure, `tick`: whole milliseconds, else the unit to a tenth.
			onNone: () => ({
				factor: 1,
				figure: (digits: string) => inUnit(digits, 'ms'),
				label: 'ms',
				show: millisecondDigits,
				tick: (ms: number) => countFormat.format(Number.round(ms, 0))
			}),
			onSome: unit => {
				function show(ms: number) {
					return fractionFormat.format(ms / unit.factor)
				}
				return {...unit, figure: (digits: string) => inUnit(digits, unit.label), show, tick: show}
			}
		})
	)
}

// The round figures a waterfall's time runs along: about four steps of 1, 2 or 5 times a power of ten, from nothing up to the last one inside the trace.
export function waterfallTicks(total: number) {
	if (total <= 0) return [0]
	const wanted = total / 4
	const magnitude = 10 ** Math.floor(Math.log10(wanted))
	const step = pipe(
		[1, 2, 5],
		Array.map(multiple => multiple * magnitude),
		Array.findFirst(candidate => candidate >= wanted),
		Option.getOrElse(() => 10 * magnitude)
	)
	return Array.makeBy(Number.increment(Math.floor(total / step)), index => index * step)
}

export function timelineOf(spans: readonly TraceSpan[], duration: Duration.Duration) {
	const whole = {end: Duration.toMillis(duration), start: 0}
	const sources = pipe(
		spans,
		Array.groupBy<TraceSpan, string>(
			span => `${appName(span.service)}:${Option.getOrUndefined(sideOf(span.service, span.runtime)) ?? ''}`
		),
		Record.toEntries,
		Array.map(entry => {
			const group = entry[1]
			const first = Array.headNonEmpty(group)
			const app = appName(first.service)
			const side = sideOf(first.service, first.runtime)
			const name = String.capitalize(app)
			// Show the union of kept work, without painting gaps or counting nested work twice.
			const ranges = MutableList.make<Range>()
			const trailing = pipe(
				group,
				Array.map(rangeOf),
				Array.sortWith(Struct.get('start'), Order.Number),
				Array.reduce(Option.none<Range>(), (previous, interval) =>
					Option.match(previous, {
						onNone: () => Option.some(interval),
						onSome: head => {
							if (interval.start <= head.end) {
								return Option.some({end: Number.max(head.end, interval.end), start: head.start})
							}
							MutableList.append(ranges, head)
							return Option.some(interval)
						}
					})
				)
			)
			return {
				app,
				id: entry[0],
				name,
				ranges: pipe(ranges, MutableList.takeAll, Array.appendAll(Option.toArray(trailing))),
				rows: Array.map(group, span => ({range: rangeOf(span), span})),
				server: Option.contains(side, 'server'),
				side
			}
		})
	)
	const servers = Array.filter(sources, Struct.get('server'))
	const backend = pipe(
		servers,
		Array.flatMap(Struct.get('ranges')),
		Array.reduce({end: whole.start, start: whole.end}, (union, interval) => ({
			end: Number.max(union.end, interval.end),
			start: Number.min(union.start, interval.start)
		}))
	)
	// Display and draw the very same window. Rounding outward keeps every backend span in it.
	const zoom = {end: Math.ceil(backend.end), start: Math.floor(backend.start)}
	const multi = sources.length > 1
	const summary = multi
		? Array.map(sources, source => {
				const span = source.server || source.rows.length !== 1 ? Option.none() : Option.some(source.rows[0].span)
				return TimelineRow.cases.Track.make({
					app: source.app,
					id: RowKey.make(Option.match(span, {onNone: () => source.id, onSome: SpanLocator.key})),
					label: source.name,
					ms: pipe(
						source.ranges,
						Array.map(range => range.end - range.start),
						Number.sumAll
					),
					side: source.side,
					span,
					tracks: Array.map(source.ranges, range => Track.within(range, whole))
				})
			})
		: Array.empty<TimelineRow>()
	const details = Array.filter(sources, source => !multi || source.server || source.rows.length !== 1)
	const serverDetail =
		multi && Array.isReadonlyArrayNonEmpty(servers)
			? [
					TimelineRow.cases.Heading.make({id: RowKey.make('server'), label: 'Server detail'}),
					TimelineRow.cases.Scale.make({...zoom, id: RowKey.make('server-scale')})
				]
			: Array.empty<TimelineRow>()
	return [
		TimelineRow.cases.Scale.make({...whole, id: RowKey.make('scale')}),
		...summary,
		...serverDetail,
		...pipe(
			details,
			Array.sortWith(Struct.get('server'), Order.flip(Order.Boolean)),
			Array.flatMap(source => {
				const zoomed = multi && source.server
				return [
					...(multi && !zoomed
						? [TimelineRow.cases.Scale.make({...whole, id: RowKey.make(`scale:${source.id}`)})]
						: []),
					...Array.map(source.rows, row =>
						TimelineRow.cases.Track.make({
							app: source.app,
							id: RowKey.make(SpanLocator.key(row.span)),
							label: row.span.name,
							ms: Duration.toMillis(row.span.durationMs),
							side: source.side,
							span: Option.some(row.span),
							tracks: [Track.within(row.range, zoomed ? zoom : whole)]
						})
					)
				]
			})
		)
	] satisfies readonly TimelineRow[]
}

// The fold row's words: how many shorter spans it holds, or that it folds them again once they show.
export function foldLabel(options: {readonly hidden: number; readonly open: boolean}) {
	return options.open ? 'Fewer spans' : `${countFormat.format(options.hidden)} shorter spans`
}

// The spans a waterfall draws: each that failed or holds a failure, and each within two levels of the root that lasts at least a thousandth of the trace. The rest fold into one row that says how many, unless only one would.
export function shownSpans(spans: readonly TraceSpan[], duration: Duration.Duration) {
	const total = Duration.toMillis(duration)
	const parents = Record.fromIterableWith(spans, span => [
		SpanLocator.key(span),
		Option.map(span.parent, SpanLocator.key)
	])
	// A failure and every span above it. A walk stops at a span it has already kept, so parents that loop end it.
	const failing = pipe(
		spans,
		Array.filter(span => span.status === 'failed'),
		Array.reduce(HashSet.empty<string>(), (kept, span) =>
			pipe(
				Array.unfold({at: Option.some(SpanLocator.key(span)), kept}, state =>
					pipe(
						state.at,
						Option.filter(key => !HashSet.has(state.kept, key)),
						Option.map(key => {
							const next = HashSet.add(state.kept, key)
							return Tuple.make(next, {at: Option.flatten(Record.get(parents, key)), kept: next})
						})
					)
				),
				Array.last,
				Option.getOrElse(() => kept)
			)
		)
	)
	const kept = pipe(
		spans,
		Array.filter(
			span =>
				HashSet.has(failing, SpanLocator.key(span)) ||
				(span.depth <= 2 && Duration.toMillis(span.durationMs) >= total / 1000)
		),
		Array.map(SpanLocator.key),
		HashSet.fromIterable
	)
	const hidden = spans.length - HashSet.size(kept)
	if (hidden < 2) return {hidden: 0, shown: (_key: string) => true}
	return {hidden, shown: (key: string) => HashSet.has(kept, key)}
}
