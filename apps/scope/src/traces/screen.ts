import type {DateTime} from 'effect'
import {
	Predicate,
	Array,
	Boolean,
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

import type {RowData, ToolbarAction} from '@deslop/components/model'
import {ageOf, clockOf, durationOf} from '@deslop/runtime/shared/format'

import type {ScopeReadFailure} from '#reads'

import {problemDot} from '#operations/screen.ts'
import {DiagnosticRead, Side, TraceRead, TraceSpan, appName, sideOf, spanKey} from '#telemetry/contract.ts'
import type {Attributes, OperationTrace, SpanLocator, TraceId} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {logRows, spanOf, spanDetail} from '#telemetry/screen.ts'
import {diagnosis} from '#telemetry/shared.ts'

const SIDE = {ci: 'CI', mobile: 'iPhone', server: 'Server', web: 'Web'}

// A trace's name in a row or heading: the source's own number when it has one, else the id's short form.
function traceLabel(trace: OperationTrace) {
	return Option.getOrElse(trace.label, () => String.slice(trace.id, 0, 8))
}

export function traceRow(trace: OperationTrace, now: DateTime.Utc) {
	const reason = Option.map(trace.failure, failure => `Failed in ${failure.span}`)
	return {
		id: `trace:${trace.id}`,
		line: clockOf(trace.start, 'second'),
		...problemDot(Option.isSome(reason), Option.getOrElse(reason, Function.constant(''))),
		title: traceLabel(trace),
		trailing: `${ageOf(trace.start, now)} · ${durationOf(trace.duration)}`
	} satisfies RowData
}

// The traces menu of the detail's bar: each kept trace of the operation, with its age and where it failed.
export function traceMenu(traces: readonly OperationTrace[], active: Option.Option<string>, now: DateTime.Utc) {
	if (!Array.isReadonlyArrayNonEmpty(traces)) return []
	return [
		{
			id: 'traces',
			label: 'Traces',
			menu: Array.map(traces, item => ({
				checked: Option.contains(active, `trace:${item.id}`),
				id: `trace:${item.id}`,
				label: `${traceLabel(item)} · ${ageOf(item.start, now)} · ${durationOf(item.duration)}${Option.match(
					item.failure,
					{onNone: Function.constant(''), onSome: failure => ` · Failed in ${failure.span}`}
				)}`
			})),
			repeatsList: true,
			symbol: 'chevron.down'
		} satisfies ToolbarAction
	]
}

export type Chart = {active?: string; duration: Duration.Duration; spans: readonly TraceSpan[]; width: number}

// Paint the timeline while the independently keyed diagnostics catch up.
export function detailOf(options: {
	activeTrace: Option.Option<{id: TraceId; summary: Option.Option<OperationTrace>}>
	chartWidth: number
	failed: boolean
	loading: boolean
	now: DateTime.Utc
	operation: Option.Option<string>
	pickedSpan: Option.Option<SpanLocator>
	read: AsyncResult.AsyncResult<TraceRead, ScopeReadFailure>
	diagnostics: DiagnosticSelection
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
	const spanRead = options.diagnostics.span?.result
	const selected = Option.flatMap(focus, locator =>
		Array.findFirst(trace.spans, span => spanKey(span) === spanKey(locator))
	)
	const attributes = options.diagnostics.span?.attributes ?? Option.none<Attributes>()
	const label = Option.match(active.summary, {onNone: () => String.slice(active.id, 0, 8), onSome: traceLabel})
	const start = Option.match(active.summary, {onNone: () => trace.start, onSome: summary => summary.start})

	return {
		chart: {
			...pipe(focus, Option.map(spanKey), Option.match({onNone: () => ({}), onSome: current => ({active: current})})),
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
		spanMissing:
			spanRead !== undefined && Option.exists(AsyncResult.value(spanRead), DiagnosticRead.isAnyOf(['Missing'])),
		started: Option.some(clockOf(start, 'second')),
		state: 'ready' as const,
		title: pipe(
			options.operation,
			Option.orElse(() => Option.map(root, span => span.name)),
			Option.getOrElse(Function.constant(label))
		)
	}
}

// The trace's title names the detail page, which draws its line beneath.
export function detailHeading(detail: ReturnType<typeof detailOf>) {
	if (detail.state !== 'ready') return {title: 'Trace'}
	return {subtitle: detail.line, title: detail.title}
}

export const RUNTIME_LABELS = {ci: 'CI', mobile: 'iPhone', server: 'Server', web: 'Web'}
export function inlineError(span?: TraceSpan) {
	if (span?.status !== 'failed') return Option.none<string>()
	return diagnosis(span)
}

export function milliseconds(ms: number) {
	if (ms > 0 && ms < 0.1) return '<0.1'
	return `${Number.round(ms, 1)}`
}

export function spanLabel(span: TraceSpan, value: string, error: Option.Option<string>, side?: Side) {
	const runtime = Option.match(Option.fromUndefinedOr(side), {
		onNone: Function.constant(''),
		onSome: known => ` ${RUNTIME_LABELS[known]}`
	})
	const reason = Boolean.match(span.status === 'failed', {
		onFalse: Function.constant(''),
		onTrue: () =>
			Option.match(error, {onNone: Function.constant(', failed'), onSome: message => `, failed: ${message}`})
	})
	return `${span.name}, ${appName(span.service)}${runtime}, ${value} ms at ${milliseconds(Duration.toMillis(span.offsetMs))} ms${reason}`
}

export function resize(event: string, payload: unknown) {
	const key = Boolean.match(event === 'globalEvent', {
		onFalse: Function.constant('layout' as const),
		onTrue: Function.constant('onGeometryChange' as const)
	})
	if (!Predicate.hasProperty(payload, key)) return Option.none<number>()
	const measured = payload[key]
	if (Predicate.hasProperty(measured, 'width') && Predicate.isNumber(measured.width)) {
		return Option.some(measured.width)
	}
	return Option.none<number>()
}

type Range = {start: number; end: number}

type Track = typeof Track.Type
const Track = Schema.Struct({left: Schema.Finite, width: Schema.Finite})

export type TimelineRow = typeof TimelineRow.Type
export const TimelineRow = Schema.TaggedUnion({
	Heading: {caption: Schema.optionalKey(Schema.String), id: Schema.String, label: Schema.String},
	Scale: {end: Schema.Finite, id: Schema.String, start: Schema.Finite},
	Track: {
		app: Schema.String,
		id: Schema.String,
		label: Schema.String,
		ms: Schema.Finite,
		overview: Schema.Boolean,
		side: Schema.UndefinedOr(Side),
		span: Schema.UndefinedOr(TraceSpan),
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

// A waterfall figure its column fits: milliseconds, or seconds past ten where four digits would truncate.
export function figureOf(ms: number) {
	if (ms > 10_000) return `${Number.round(ms / 1000, 1)} s`
	return milliseconds(ms)
}

export function timelineOf(spans: readonly TraceSpan[], duration: Duration.Duration, flat: boolean) {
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
				side: Option.getOrUndefined(side)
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
	const summary = Boolean.match(multi, {
		onFalse: Array.empty<TimelineRow>,
		onTrue: () =>
			Array.map(sources, source => {
				const span = Boolean.match(source.server || source.rows.length !== 1, {
					onFalse: () => source.rows[0].span,
					onTrue: Function.constUndefined
				})
				return TimelineRow.cases.Track.make({
					app: source.app,
					id: Option.match(Option.fromUndefinedOr(span), {onNone: () => source.id, onSome: spanKey}),
					label: Boolean.match(flat, {onFalse: () => source.label, onTrue: () => source.name}),
					ms: pipe(
						source.ranges,
						Array.map(range => range.end - range.start),
						Number.sumAll
					),
					overview: true,
					side: source.side,
					span,
					tracks: Array.map(source.ranges, range => trackOf(range, whole)),
					wide: !flat
				})
			})
	})
	const details = Array.filter(sources, source => !multi || source.server || source.rows.length !== 1)
	return [
		...Boolean.match(flat, {
			onFalse: () => [
				TimelineRow.cases.Heading.make({
					caption: `${spans.length} ${Boolean.match(spans.length === 1, {
						onFalse: Function.constant('spans'),
						onTrue: Function.constant('span')
					})}`,
					id: 'request',
					label: 'Whole request'
				}),
				...summary,
				TimelineRow.cases.Scale.make({...whole, id: 'scale'})
			],
			onTrue: () => [TimelineRow.cases.Scale.make({...whole, id: 'scale'}), ...summary]
		}),
		...Boolean.match(multi && Array.isReadonlyArrayNonEmpty(servers), {
			onFalse: Array.empty<TimelineRow>,
			onTrue: () => [
				TimelineRow.cases.Heading.make({
					...Boolean.match(flat, {onFalse: () => ({caption: `${zoom.start}–${zoom.end} ms`}), onTrue: () => ({})}),
					id: 'server',
					label: 'Server detail'
				}),
				...Boolean.match(flat, {
					onFalse: Array.empty<TimelineRow>,
					onTrue: () => [TimelineRow.cases.Scale.make({...zoom, id: 'server-scale'})]
				})
			]
		}),
		...pipe(
			details,
			Array.sortWith(source => source.server, Order.flip(Order.Boolean)),
			Array.flatMap(source => {
				const zoomed = multi && source.server
				return [
					...Boolean.match(flat, {
						onFalse: () => [
							TimelineRow.cases.Heading.make({
								id: `heading:${source.id}`,
								label: Boolean.match(zoomed, {onFalse: () => source.label, onTrue: () => source.name})
							})
						],
						onTrue: () =>
							Boolean.match(multi && !zoomed, {
								onFalse: Array.empty<TimelineRow>,
								onTrue: () => [TimelineRow.cases.Scale.make({...whole, id: `scale:${source.id}`})]
							})
					}),
					...Array.map(source.rows, row =>
						TimelineRow.cases.Track.make({
							app: source.app,
							id: spanKey(row.span),
							label: Boolean.match(flat || row.depth === 0, {
								onFalse: () => `${String.repeat(' ', Number.min(row.depth, 4))}└ ${row.span.name}`,
								onTrue: () => row.span.name
							}),
							ms: Duration.toMillis(row.span.durationMs),
							overview: false,
							side: source.side,
							span: row.span,
							tracks: [trackOf(row.range, Boolean.match(zoomed, {onFalse: () => whole, onTrue: () => zoom}))],
							wide: !flat && !multi
						})
					)
				]
			})
		)
	] satisfies readonly TimelineRow[]
}
