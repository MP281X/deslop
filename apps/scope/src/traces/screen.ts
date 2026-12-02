import type {DateTime} from 'effect'
import {Predicate, Array, Boolean, Duration, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {RowData, ToolbarAction} from '@deslop/components/model'
import {ageOf, clockOf, durationOf} from '@deslop/runtime/shared/format'

import type {ScopeReadFailure} from '#reads'

import {hitAreasOf, lanesOf} from './shared.ts'

import {problemDot} from '#operations/screen.ts'
import {DiagnosticRead, TraceRead, spanKey} from '#telemetry/contract.ts'
import type {Attributes, OperationTrace, SpanLocator, TraceId, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import type {DiagnosticSelection} from '#telemetry/screen.ts'
import {logRows, spanOf, spanDetail} from '#telemetry/screen.ts'

// A trace's name in a row or heading: the source's own number when it has one, else the id's short form.
function traceLabel(trace: OperationTrace) {
	return Option.getOrElse(trace.label, () => String.slice(0, 8)(trace.id))
}

export const LANE = 24
export const BAR = 22
export const SCALE = 12
// The advance of the monospaced labels at that size, a little over Menlo's 0.602 em so a label's width is never short.
const ADVANCE = SCALE * 0.61
// The app's hue over chip gray, darkened for contrast with the waterfall labels.
export const BAR_FILL = '#427773'

function waterfall(trace: TraceTree, focus: Option.Option<string>, measured: number) {
	const width = Number.max(1, measured)
	const total = Number.max(Duration.toMillis(trace.durationMs), 1)
	function pixels(duration: Duration.Duration) {
		return (Duration.toMillis(duration) / total) * width
	}
	const spans = Record.fromIterableBy(trace.spans, spanKey)

	// A label is the span's name and duration, monospaced so its width is its length times the advance: inside its bar where it fits, else after the bar's end, else before its start, else cut with an ellipsis to the most room there is.
	function geometry(span: TraceSpan) {
		const bar = Number.clamp(pixels(span.durationMs), {maximum: width, minimum: Number.min(width, 2)})
		const left = Number.clamp(pixels(span.offsetMs), {maximum: width - bar, minimum: 0})
		const full = `${span.name} · ${durationOf(span.durationMs)}`
		const options = Array.make(
			{place: 'inside' as const, room: bar - 12},
			{place: 'after' as const, room: width - left - bar - 8},
			{place: 'before' as const, room: left - 8}
		)
		const choice = pipe(
			options,
			Array.findFirst(option => option.room >= full.length * ADVANCE),
			Option.getOrElse(() =>
				Array.max(
					options,
					Order.mapInput(Order.Number, option => option.room)
				)
			)
		)
		const characters = Number.clamp(Math.floor(choice.room / ADVANCE), {maximum: full.length, minimum: 1})
		const label = Boolean.match(characters < full.length, {
			onFalse: Function.constant(full),
			onTrue: () => `${String.slice(0, characters - 1)(full)}…`
		})
		const labelWidth = label.length * ADVANCE
		return {bar, full, label, labelWidth, left, place: choice.place, room: labelWidth + 8}
	}

	// Leave enough room for a label beside its bar; later bars pack into the rest of the lane.
	const marks = Array.map(
		lanesOf(
			trace.spans,
			Record.fromIterableWith(trace.spans, span => {
				const box = geometry(span)
				function reserve(place: typeof box.place) {
					return Boolean.match(box.place === place, {
						onFalse: Function.constant(Duration.zero),
						onTrue: () => Duration.millis((box.room / width) * total)
					})
				}
				return [spanKey(span), {after: reserve('after'), before: reserve('before')}] as const
			})
		),
		entry => {
			const box = geometry(entry.span)
			const parent = Option.flatMap(entry.span.parent, locator => Record.get(spans, spanKey(locator)))
			const failed = entry.span.status === 'failed'
			const suffix = Boolean.match(failed, {onFalse: Function.constant(''), onTrue: Function.constant(', failed')})
			return {
				bar: box.bar,
				description: `${Option.match(parent, {
					onNone: () => box.full,
					onSome: ancestor => `${ancestor.name} · ${box.full}`
				})} at ${durationOf(entry.span.offsetMs)}${suffix}`,
				failed,
				label: box.label,
				labelWidth: box.labelWidth,
				lane: entry.lane,
				left: box.left,
				place: box.place,
				reach: {
					left:
						box.left - Boolean.match(box.place === 'before', {onFalse: Function.constant(0), onTrue: () => box.room}),
					right:
						box.left +
						box.bar +
						Boolean.match(box.place === 'after', {onFalse: Function.constant(0), onTrue: () => box.room})
				},
				selected: Option.contains(focus, spanKey(entry.span)),
				span: entry.span
			}
		}
	)

	return {
		bars: pipe(
			marks,
			Array.zip(
				hitAreasOf(
					Array.map(marks, mark => ({lane: mark.lane, ...mark.reach})),
					width,
					16
				)
			),
			Array.map(pair => ({...pair[0], hit: pair[1]}))
		),
		height: Array.reduce(marks, 0, (height, mark) => Number.max(height, mark.lane * LANE + BAR)),
		spans: trace.spans,
		ticks: Array.map([0, 0.25, 0.5, 0.75, 1], ratio => ({
			label: Boolean.match(ratio === 0, {
				onFalse: () => durationOf(Duration.millis(total * ratio)),
				onTrue: Function.constant('0')
			}),
			ratio
		})),
		width
	}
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

export type Chart = ReturnType<typeof waterfall>

// The shell's clock changes the age, never the geometry.
const layouts = new WeakMap<TraceTree, {focus?: string; width: number; chart: Chart}>()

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
	const label = Option.match(active.summary, {onNone: () => String.slice(0, 8)(active.id), onSome: traceLabel})
	const start = Option.match(active.summary, {onNone: () => trace.start, onSome: summary => summary.start})
	const key = Option.map(focus, spanKey)
	const id = Option.getOrUndefined(key)

	return {
		chart: pipe(
			Option.fromUndefinedOr(layouts.get(trace)),
			Option.filter(entry => entry.focus === id && entry.width === options.chartWidth),
			Option.getOrElse(() => {
				const entry = {
					chart: waterfall(trace, key, options.chartWidth),
					...Option.match(key, {onNone: () => ({}), onSome: value => ({focus: value})}),
					width: options.chartWidth
				}
				layouts.set(trace, entry)
				return entry
			})
		).chart,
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
