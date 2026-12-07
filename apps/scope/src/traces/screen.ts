import type {DateTime} from 'effect'
import {
	Predicate,
	Array,
	Duration,
	Function,
	MutableHashMap,
	MutableList,
	Number,
	Option,
	Order,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {PaneRead} from '@deslop/components/native/pane'
import type {RowData} from '@deslop/components/row'
import {ageOf, durationOf, inZone} from '@deslop/runtime/shared/format'

import type {ScopeReadFailure} from '#reads'

import {problemDot} from '#operations/screen.ts'
import {DiagnosticRead, Side, TraceRead, TraceSpan, appName, sideOf, spanKey} from '#telemetry/contract.ts'
import type {OperationTrace, SpanLocator, TraceId} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {logRows, spanOf, spanDetail} from '#telemetry/screen.ts'
import {diagnosis} from '#telemetry/shared.ts'

const SIDE = {mobile: 'iPhone', server: 'Server', web: 'Web'}

// A trace's name in a row or heading: the source's own number when it has one, else the id's short form.
function traceLabel(trace: OperationTrace) {
	return Option.getOrElse(trace.label, () => String.slice(trace.id, 0, 8))
}

// A run's row: its age leads, the duration closes the line and a failed run names its failing span beneath.
export function runRow(trace: OperationTrace, now: DateTime.Utc) {
	const age = ageOf(trace.start, now)
	const reason = Option.map(trace.failure, failure => `Failed in ${failure.span}`)
	return {
		id: `trace:${trace.id}`,
		line: Option.getOrElse(reason, () => `${traceLabel(trace)} · ${inZone(trace.start, 'second')}`),
		overline: Option.none(),
		problem: problemDot(Option.getOrElse(reason, Function.constant('')), {failed: Option.isSome(reason)}),
		summary: Option.none(),
		title: age === 'now' ? 'Just now' : `${age} ago`,
		trailing: Option.some(durationOf(trace.duration))
	} satisfies RowData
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
}) {
	const active = Option.getOrUndefined(options.activeTrace)
	if (active === undefined) {
		if (options.loading) return {state: 'loading' as const}
		return {
			state: 'empty' as const,
			text: Option.match(options.operation, {
				onNone: Function.constant('Select an operation'),
				onSome: Function.constant('No traces in this time frame')
			})
		}
	}
	if (options.failed) return {state: 'problem' as const}
	const result = Option.getOrUndefined(AsyncResult.value(options.read))
	if (result === undefined || !TraceRead.isAnyOf(['Present'])(result)) return {state: 'loading' as const}
	const trace = result.trace
	const root = Array.findFirst(trace.spans, span => span.depth === 0)
	const focus = spanOf(trace, options.pickedSpan)
	const spanRead = Option.map(options.diagnostics.span, page => page.result)
	const selected = Option.flatMap(focus, locator =>
		Array.findFirst(trace.spans, span => spanKey(span) === spanKey(locator))
	)
	const attributes = Option.flatMap(options.diagnostics.span, page => page.attributes)
	const label = Option.match(active.summary, {onNone: () => String.slice(active.id, 0, 8), onSome: traceLabel})
	const start = Option.match(active.summary, {onNone: () => trace.start, onSome: summary => summary.start})

	return {
		chart: {
			active: Option.map(focus, spanKey),
			duration: trace.durationMs,
			spans: trace.spans,
			width: options.chartWidth
		} satisfies Chart,
		line: pipe(
			[label, ageOf(start, options.now), durationOf(trace.durationMs)],
			Array.filter(String.isNonEmpty),
			Array.join(' · ')
		),
		logs: logRows(options.diagnostics.trace),
		span: Option.map(Option.all({attrs: attributes, span: selected}), found => spanDetail(found.span, found.attrs)),
		spanLogs: logRows(options.diagnostics.span),
		spanMissing: Option.exists(spanRead, read =>
			Option.exists(AsyncResult.value(read), DiagnosticRead.isAnyOf(['Missing']))
		),
		started: Option.some(inZone(start, 'second')),
		state: 'ready' as const,
		title: pipe(
			options.operation,
			Option.orElse(() => Option.map(root, span => span.name)),
			Option.getOrElse(Function.constant(label))
		)
	}
}

// How the chosen operation's pane stands: its trace still on its way, or failed to load.
export function detailReadOf(detail: ReturnType<typeof detailOf>) {
	if (detail.state === 'loading') {
		return {loading: true, problem: Option.none<string>(), retry: false} satisfies PaneRead
	}
	if (detail.state === 'problem') {
		return {loading: false, problem: Option.some('Couldn’t load the trace'), retry: true} satisfies PaneRead
	}
	return {loading: false, problem: Option.none<string>(), retry: false} satisfies PaneRead
}

export const RUNTIME_LABELS = {mobile: 'iPhone', server: 'Server', web: 'Web'}
export function inlineError(span: Option.Option<TraceSpan>) {
	return pipe(
		span,
		Option.filter(current => current.status === 'failed'),
		Option.flatMap(diagnosis)
	)
}

export function milliseconds(ms: number) {
	if (ms > 0 && ms < 0.1) return '<0.1'
	return `${Number.round(ms, 1)}`
}

export function spanLabel(span: TraceSpan, value: string, error: Option.Option<string>, side: Option.Option<Side>) {
	const runtime = Option.match(side, {onNone: Function.constant(''), onSome: known => ` ${RUNTIME_LABELS[known]}`})
	const reason =
		span.status === 'failed'
			? Option.match(error, {onNone: Function.constant(', failed'), onSome: message => `, failed: ${message}`})
			: ''
	return `${span.name}, ${appName(span.service)}${runtime}, ${value} ms at ${milliseconds(Duration.toMillis(span.offsetMs))} ms${reason}`
}

export function resize(event: string, payload: unknown) {
	const key = event === 'globalEvent' ? ('onGeometryChange' as const) : ('layout' as const)
	if (!Predicate.hasProperty(payload, key)) return Option.none<number>()
	const measured = payload[key]
	if (Predicate.hasProperty(measured, 'width') && Predicate.isNumber(measured.width)) {
		return Option.some(measured.width)
	}
	return Option.none<number>()
}

type Range = {end: number; start: number}

type Track = typeof Track.Type
const Track = Schema.Struct({left: Schema.Finite, width: Schema.Finite})

export type TimelineRow = typeof TimelineRow.Type
export const TimelineRow = Schema.TaggedUnion({
	Heading: {
		app: Schema.OptionFromOptionalKey(Schema.String),
		caption: Schema.OptionFromOptionalKey(Schema.String),
		id: Schema.String,
		label: Schema.String
	},
	Scale: {end: Schema.Finite, id: Schema.String, start: Schema.Finite},
	Track: {
		app: Schema.String,
		id: Schema.String,
		label: Schema.String,
		ms: Schema.Finite,
		overview: Schema.Boolean,
		side: Schema.OptionFromUndefinedOr(Side),
		span: Schema.OptionFromUndefinedOr(TraceSpan),
		tracks: Schema.Array(Track),
		wide: Schema.Boolean
	}
})

function trackOf(range: Range, window: Range) {
	const length = window.end - window.start
	if (length <= 0) return {left: 0, width: 0}
	return {left: (range.start - window.start) / length, width: (range.end - range.start) / length} satisfies Track
}

function rangeOf(span: TraceSpan) {
	const start = Duration.toMillis(span.offsetMs)
	return {end: start + Duration.toMillis(span.durationMs), start}
}

// The one unit a waterfall's ruler and rows read in: seconds once it runs past ten, else milliseconds.
export function unitOf(duration: Duration.Duration) {
	const seconds = Duration.toMillis(duration) > 10_000
	return {
		label: seconds ? 's' : 'ms',
		show: (ms: number) => (seconds ? `${Number.round(ms / 1000, 1)}` : milliseconds(ms))
	}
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
	return Array.makeBy(Math.floor(total / step) + 1, index => index * step)
}

export function timelineOf(
	spans: readonly TraceSpan[],
	duration: Duration.Duration,
	options: {readonly flat: boolean}
) {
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
				Array.sortWith(item => item.start, Order.Number),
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
			const depths = MutableHashMap.empty<string, number>()
			return {
				app,
				id: entry[0],
				label: Option.match(side, {onNone: () => name, onSome: value => `${name} · ${SIDE[value]}`}),
				name,
				ranges: pipe(ranges, MutableList.takeAll, Array.appendAll(Option.toArray(trailing))),
				rows: Array.map(group, span => {
					// Indent only through a group's parents; a handoff starts at the group's margin.
					const depth = Option.match(span.parent, {
						onNone: Function.constant(0),
						onSome: parent =>
							pipe(depths, MutableHashMap.get(spanKey(parent)), Option.getOrElse(Function.constant(-1))) + 1
					})
					MutableHashMap.set(depths, spanKey(span), depth)
					return {depth, range: rangeOf(span), span}
				}),
				server: Option.contains(side, 'server'),
				side
			}
		})
	)
	const servers = Array.filter(sources, source => source.server)
	const backend = pipe(
		servers,
		Array.flatMap(source => source.ranges),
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
					id: Option.match(span, {onNone: () => source.id, onSome: spanKey}),
					label: options.flat ? source.name : source.label,
					ms: pipe(
						source.ranges,
						Array.map(range => range.end - range.start),
						Number.sumAll
					),
					overview: true,
					side: source.side,
					span,
					tracks: Array.map(source.ranges, range => trackOf(range, whole)),
					wide: !options.flat
				})
			})
		: Array.empty<TimelineRow>()
	const details = Array.filter(sources, source => !multi || source.server || source.rows.length !== 1)
	const spanWord = spans.length === 1 ? 'span' : 'spans'
	const overview = options.flat
		? [TimelineRow.cases.Scale.make({...whole, id: 'scale'}), ...summary]
		: [
				TimelineRow.cases.Heading.make({
					app: Option.none(),
					caption: Option.some(`${spans.length} ${spanWord}`),
					id: 'request',
					label: 'Whole request'
				}),
				...summary,
				TimelineRow.cases.Scale.make({...whole, id: 'scale'})
			]
	const serverCaption = options.flat ? Option.none() : Option.some(`${zoom.start}–${zoom.end} ms`)
	const serverScale = options.flat
		? [TimelineRow.cases.Scale.make({...zoom, id: 'server-scale'})]
		: Array.empty<TimelineRow>()
	const serverDetail =
		multi && Array.isReadonlyArrayNonEmpty(servers)
			? [
					TimelineRow.cases.Heading.make({
						app: Option.none(),
						caption: serverCaption,
						id: 'server',
						label: 'Server detail'
					}),
					...serverScale
				]
			: Array.empty<TimelineRow>()
	return [
		...overview,
		...serverDetail,
		...pipe(
			details,
			Array.sortWith(source => source.server, Order.flip(Order.Boolean)),
			Array.flatMap(source => {
				const zoomed = multi && source.server
				const scale = multi && !zoomed ? [TimelineRow.cases.Scale.make({...whole, id: `scale:${source.id}`})] : []
				const heading = TimelineRow.cases.Heading.make({
					app: Option.some(source.app),
					caption: Option.none(),
					id: `heading:${source.id}`,
					label: zoomed ? source.name : source.label
				})
				return [
					...(options.flat ? scale : [heading]),
					...Array.map(source.rows, row =>
						TimelineRow.cases.Track.make({
							app: source.app,
							id: spanKey(row.span),
							label:
								options.flat || row.depth === 0
									? row.span.name
									: `${String.repeat(' ', Number.min(row.depth, 4))}└ ${row.span.name}`,
							ms: Duration.toMillis(row.span.durationMs),
							overview: false,
							side: source.side,
							span: Option.some(row.span),
							tracks: [trackOf(row.range, zoomed ? zoom : whole)],
							wide: !options.flat && !multi
						})
					)
				]
			})
		)
	] satisfies readonly TimelineRow[]
}
