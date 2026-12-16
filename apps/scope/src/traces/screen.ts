import type {DateTime} from 'effect'
import {
	Predicate,
	Array,
	HashSet,
	Duration,
	Equal,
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
import {Component, UiSchema} from 'effect/ui'

import {
	ageOf,
	Figure,
	agoOf,
	countFormat,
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
import {DiagnosticRead, Side, SpanLocator, TraceRead, TraceSpan, TraceId, appName, sideOf} from '#telemetry/contract.ts'
import type {OperationTrace, TraceTree} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {
	changePage,
	diagnosticOf,
	diagnosticSubscriptions,
	DiagnosticStates,
	DiagnosticUpdate,
	failureOf,
	logRows,
	recordDiagnostic,
	spanOf,
	spanDetail
} from '#telemetry/screen.ts'
import {brokenSpans, diagnosis} from '#telemetry/shared.ts'

const SIDE = {mobile: 'iPhone', server: 'Server', web: 'Web'}
// Milliseconds in each unit a duration reads in.
const UNIT_FACTORS: Record<string, number> = {h: 3_600_000, min: 60_000, s: 1000}

export type SpanState = typeof SpanState.Type
export const SpanState = Schema.Literals(['failed', 'denied', 'passed'])

// A span's state as every surface marks it, with the word and tone it takes.
export const SPAN_STATES = {
	denied: {label: 'Denied', tone: 'warning'},
	failed: {label: 'Failed', tone: 'error'},
	passed: {label: 'Passed', tone: 'healthy'}
} as const satisfies Record<SpanState, {readonly label: string; readonly tone: Tone}>

// Each span's one state on web, MCP and iPhone: failed where a failure began and on the root of that span's branch, denied where only a sign-in was missing, and passed otherwise, the spans a failure only passed through and other branches' roots included.
export function spanStates(spans: readonly TraceSpan[]) {
	const broken = brokenSpans(spans)
	// The walk lists each root before the spans under it, so the latest root seen is the one a span hangs from.
	const failedRoots = Array.reduce(spans, {failed: HashSet.empty<string>(), root: ''}, (state, span) => {
		const root = span.depth === 0 ? SpanLocator.key(span) : state.root
		return {failed: HashSet.has(broken, SpanLocator.key(span)) ? HashSet.add(state.failed, root) : state.failed, root}
	}).failed
	return (span: TraceSpan) => {
		const key = SpanLocator.key(span)
		if (HashSet.has(broken, key) || HashSet.has(failedRoots, key)) return 'failed' as const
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
	failure: Option.Option<string>
	omitted: number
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
		age: agoOf(start, options.now),
		app: Option.map(root, span => appName(span.service)),
		chart: {
			active: Option.map(focus, SpanLocator.key),
			duration: trace.durationMs,
			failure: Option.map(trace.failure, SpanLocator.key),
			omitted: trace.omitted,
			spans: trace.spans,
			width: options.chartWidth
		} satisfies Chart,
		// Why the trace failed, from the span where it broke.
		failure: pipe(
			trace.failure,
			Option.flatMap(locator => Array.findFirst(trace.spans, span => SpanLocator.same(span, locator))),
			Option.map(span => ({...failureOf(span), duration: durationOf(span.durationMs)}))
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
		),
		traceId: active.id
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

// The ruler's unit and its figures.
export function unitOf(duration: Duration.Duration) {
	// The unit the trace's own duration reads in, so the ruler's last figure and the row's agree: `5 h` over `0 · 2.5 · 5 h`.
	const label = durationFigure(duration).unit
	if (label === 'ms') {
		return {
			factor: 1,
			figure: (digits: string) => inUnit(digits, 'ms'),
			label,
			show: millisecondDigits,
			tick: millisecondDigits
		}
	}
	const factor = UNIT_FACTORS[label] ?? 1
	function show(ms: number) {
		return fractionFormat.format(ms / factor)
	}
	return {factor, figure: (digits: string) => inUnit(digits, label), label, show, tick: show}
}

// A ruler must reach both ends of the interval, even when its duration is not a round number.
export function waterfallTicks(start: number, end: number) {
	return Tuple.make(start, (start + end) / 2, end)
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

// The most span rows a waterfall draws at once, open or folded, so a trace of thousands of spans stays a screenful of work on every surface.
export const SPAN_ROWS = 120

// The deepest step a span's name takes in; deeper spans line up with it, so a long chain of nested spans keeps its names in view.
export const INDENT_LEVELS = 5

// What the rows the waterfall leaves out say: the shorter spans the fold holds, and past the row limit how many more the trace kept.
export function omittedLabel(count: number) {
	return `${countFormat.format(count)} more ${count === 1 ? 'span' : 'spans'} not drawn`
}

// The spans a waterfall draws, in walk order. The picked span, each that failed and its nearest callers, and each within two levels of the root that lasts at least a thousandth of the trace show; the rest fold into one row that says how many, unless only one would. Open or folded, at most SPAN_ROWS are drawn: the picked span and the failure first, then the longer spans, then the shorter ones.
export function waterfallSpans(
	spans: readonly TraceSpan[],
	duration: Duration.Duration,
	options: {readonly active: Option.Option<string>; readonly failure?: Option.Option<string>; readonly open: boolean}
) {
	const total = Duration.toMillis(duration)
	const parents = Record.fromIterableWith(spans, span => [
		SpanLocator.key(span),
		Option.map(span.parent, SpanLocator.key)
	])
	// Keep the nearest callers of each failure. A long call chain must leave room for the cause itself.
	const origin = options.failure ?? Option.none()
	function pinned(span: TraceSpan) {
		const key = SpanLocator.key(span)
		return Option.contains(options.active, key) || Option.contains(origin, key)
	}
	const causes = Array.filter(spans, span => span.status === 'failed' || pinned(span))
	const broken = brokenSpans(spans)
	const failing = pipe(
		causes,
		Array.flatMap(span =>
			Array.unfold({at: Option.some(SpanLocator.key(span)), depth: 0}, state =>
				state.depth > INDENT_LEVELS
					? Option.none()
					: Option.map(state.at, key =>
							Tuple.make(key, {at: Option.flatten(Record.get(parents, key)), depth: Number.increment(state.depth)})
						)
			)
		),
		HashSet.fromIterable
	)
	function first(span: TraceSpan) {
		return HashSet.has(failing, SpanLocator.key(span))
	}
	function longer(span: TraceSpan) {
		return first(span) || (span.depth <= 2 && Duration.toMillis(span.durationMs) >= total / 1000)
	}
	const shorter = pipe(spans, Array.filter(Predicate.not(longer)), Array.map(SpanLocator.key), HashSet.fromIterable)
	// A fold only offers rows that will actually fit when opened.
	const revealed = Number.min(HashSet.size(shorter), SPAN_ROWS - (spans.length - HashSet.size(shorter)))
	const folds = revealed >= 2
	function isShort(id: string) {
		return folds && HashSet.has(shorter, id)
	}
	const wanted = options.open || !folds ? spans : Array.filter(spans, longer)
	const drawn = pipe(
		[
			...Array.filter(causes, pinned),
			// A long chain of wrappers carrying the same error must not crowd out a second cause.
			...Array.filter(causes, span => HashSet.has(broken, SpanLocator.key(span))),
			...causes,
			...Array.filter(wanted, first),
			...Array.filter(wanted, span => !first(span) && !isShort(SpanLocator.key(span))),
			...Array.filter(wanted, span => !first(span) && isShort(SpanLocator.key(span)))
		],
		Array.map(SpanLocator.key),
		Array.dedupe,
		Array.take(SPAN_ROWS),
		HashSet.fromIterable
	)
	return {
		broken,
		// The spans the trace kept beyond the rows drawn, the fold aside.
		clipped: Number.max(0, spans.length - SPAN_ROWS),
		drawn: (id: string) => HashSet.has(drawn, id),
		// How many shorter spans the fold holds, or none when it would hold fewer than two.
		hidden: folds ? revealed : 0,
		short: isShort,
		spans: Array.filter(spans, span => HashSet.has(drawn, SpanLocator.key(span)))
	}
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
