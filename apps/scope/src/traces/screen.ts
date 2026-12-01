import {Subscription} from '@effect/ui'

import type {DateTime} from 'effect'
import {
	Array,
	Boolean,
	Duration,
	Formatter,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {RowData, ToolbarAction} from '@deslop/components/model'
import {needsSignInCause} from '@deslop/runtime/client/live-stream'
import {observeRead, readState} from '@deslop/runtime/client/shell'
import {ageOf, clockOf, durationOf} from '@deslop/runtime/shared/format'

import {ScopeReadFailure, ScopeReads, encodeDiagnostic} from '#reads'

import {hitAreasOf, lanesOf} from './shared.ts'

import {problemDot} from '#operations/screen.ts'
import {DiagnosticRead, LogCursor, TraceRead, appName, locatorOf, spanKey} from '#telemetry/contract.ts'
import type {Attributes, OperationTrace, SpanLocator, TraceId, TraceSpan, TraceTree} from '#telemetry/contract.ts'

// The HTTP attributes a failed span's error line already reads, so its details do not repeat them.
const HTTP_ATTRIBUTES = [
	'http.request.method',
	'http.response.status_code',
	'server.address',
	'server.port',
	'url.full',
	'url.path',
	'url.scheme'
] as const

const STATUS: Record<string, string> = {
	400: 'Bad Request',
	401: 'Unauthorized',
	403: 'Forbidden',
	404: 'Not Found',
	407: 'Proxy Authentication Required',
	409: 'Conflict',
	422: 'Unprocessable Entity',
	429: 'Too Many Requests',
	500: 'Server Error',
	502: 'Bad Gateway',
	503: 'Unavailable',
	504: 'Gateway Timeout'
}

const DiagnosticResult = AsyncResult.Schema({error: ScopeReadFailure, success: DiagnosticRead})
export type LogScope = typeof LogScope.Type
export const LogScope = Schema.Literals(['span', 'trace'])

export type DiagnosticState = typeof DiagnosticState.Type
const DiagnosticState = Schema.Struct({
	history: Schema.Array(LogCursor),
	scope: Schema.String,
	value: Schema.optionalKey(Schema.Struct({key: Schema.String, result: DiagnosticResult}))
})

type DiagnosticStates = typeof DiagnosticStates.Type
export const DiagnosticStates = Schema.Struct({
	span: Schema.optionalKey(DiagnosticState),
	trace: Schema.optionalKey(DiagnosticState)
})

type DiagnosticUpdate = typeof DiagnosticUpdate.Type
export const DiagnosticUpdate = Schema.Struct({key: Schema.String, result: DiagnosticResult, scope: LogScope})

export type LogDirection = typeof LogDirection.Type
export const LogDirection = Schema.Literals(['next', 'previous'])

export type DiagnosticSelection = {span?: ReturnType<typeof diagnosticOf>; trace?: ReturnType<typeof diagnosticOf>}

function diagnosticOf(id: TraceId, span: Option.Option<SpanLocator>, state?: DiagnosticState) {
	const scope = Option.match(span, {onNone: () => id, onSome: locator => `${id}:${spanKey(locator)}`})
	const current = Boolean.match(state?.scope === scope, {onFalse: Function.constUndefined, onTrue: () => state})
	const history = current?.history ?? []
	const key = encodeDiagnostic({after: Array.last(history), id, span})
	const result = Boolean.match(current?.value?.key === key, {
		onFalse: AsyncResult.initial,
		onTrue: () => current?.value?.result ?? AsyncResult.initial()
	})
	const present = Option.filter(AsyncResult.value(result), DiagnosticRead.isAnyOf(['Present']))
	const attributes = pipe(
		current?.value,
		Option.fromUndefinedOr,
		Option.flatMap(value => AsyncResult.value(value.result)),
		Option.filter(DiagnosticRead.isAnyOf(['Present'])),
		Option.flatMap(page => page.attributes)
	)
	return {
		attributes,
		history,
		key,
		next: Option.flatMap(present, page => page.next),
		present,
		result,
		scope,
		value: current?.value
	}
}

export function changePage(page: ReturnType<typeof diagnosticOf>, direction: LogDirection): DiagnosticState {
	const history = Boolean.match(direction === 'previous', {
		onFalse: () => [...page.history, ...Option.toArray(page.next)],
		onTrue: () => Array.take(page.history, page.history.length - 1)
	})
	if (page.value === undefined) return {history, scope: page.scope}
	return {history, scope: page.scope, value: page.value}
}

// A deliberate locator never borrows a different span's diagnostic.
function spanOf(trace: TraceTree, picked: Option.Option<SpanLocator>) {
	return pipe(
		picked,
		Option.orElse(() => trace.failure),
		Option.orElse(() =>
			pipe(
				trace.spans,
				Array.findFirst(span => span.depth === 0),
				Option.map(locatorOf)
			)
		)
	)
}

export function diagnosticReads(
	timeline: Option.Option<TraceRead>,
	pickedSpan: Option.Option<SpanLocator>,
	diagnostics: DiagnosticStates
) {
	return pipe(
		timeline,
		Option.filter(TraceRead.isAnyOf(['Present'])),
		Option.match({
			onNone: Function.constant<DiagnosticSelection>({}),
			onSome: result => ({
				...Option.match(spanOf(result.trace, pickedSpan), {
					onNone: () => ({}),
					onSome: locator => ({span: diagnosticOf(result.trace.id, Option.some(locator), diagnostics.span)})
				}),
				trace: diagnosticOf(result.trace.id, Option.none(), diagnostics.trace)
			})
		})
	)
}

export function traceReadState(
	timeline: AsyncResult.AsyncResult<TraceRead, ScopeReadFailure>,
	diagnostics: DiagnosticSelection
) {
	const reads = Array.getSomes(
		Array.map([diagnostics.span, diagnostics.trace], item =>
			Option.map(Option.fromUndefinedOr(item), value => value.result)
		)
	)
	return {
		diagnosticState: readState(reads),
		signInReads: Array.filter<AsyncResult.AsyncResult<unknown, ScopeReadFailure>>([timeline, ...reads], result =>
			Option.exists(AsyncResult.cause(result), needsSignInCause)
		),
		traceState: readState([timeline])
	}
}

function diagnosticSubscription<M>(receive: (update: DiagnosticUpdate) => M, scope: LogScope, key?: string) {
	return (
		key !== undefined &&
		Subscription.make(`Scope/Diagnostic/${scope}`, key, current =>
			observeRead(
				ScopeReads.useSync(reads => reads.diagnostic(current)),
				result => receive({key: current, result, scope})
			)
		)
	)
}

export function diagnosticSubscriptions<M>(reads: DiagnosticSelection, receive: (update: DiagnosticUpdate) => M) {
	return [
		diagnosticSubscription(receive, 'span', reads.span?.key),
		diagnosticSubscription(receive, 'trace', reads.trace?.key)
	]
}

export function recordDiagnostic(diagnostics: DiagnosticStates, reads: DiagnosticSelection, update: DiagnosticUpdate) {
	const page = reads[update.scope]
	if (page === undefined || page.key !== update.key) return undefined
	return {
		...diagnostics,
		[update.scope]: {
			history: page.history,
			scope: page.scope,
			value: {key: page.key, result: update.result}
		} satisfies DiagnosticState
	}
}

type Wrapped = typeof Wrapped.Type
const Wrapped = Schema.Record(Schema.String, Schema.Json)

// A trace's name in a row or heading: the source's own number when it has one, else the id's short form.
function traceLabel(trace: OperationTrace) {
	return Option.getOrElse(trace.label, () => String.slice(0, 8)(trace.id))
}

// An attribute's one value as text; an array or map OTLP sent keeps its wrapping, such as {arrayValue: …}, shown as JSON.
function valueOf(value: Schema.Json) {
	if (Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)) return `${value}`
	return pipe(
		Schema.decodeUnknownOption(Wrapped)(value),
		Option.flatMap(wrapped => Array.head(Record.values(wrapped))),
		Option.filter(inner => Predicate.isString(inner) || Predicate.isNumber(inner) || Predicate.isBoolean(inner)),
		Option.match({onNone: () => Formatter.formatJson(value), onSome: inner => `${inner}`})
	)
}

// Omit service.name, trace.label and values equal to the span name; failed spans also omit HTTP attributes, and error.type is omitted when it repeats the HTTP status.
function attributesOf(span: TraceSpan, values: Attributes) {
	const failing = span.status === 'failed'
	const attributes = pipe(
		Record.toEntries(values),
		Array.filter(entry => entry[0] !== 'service.name'),
		Array.map(entry => ({key: entry[0], value: valueOf(entry[1])}))
	)
	const status = Array.findFirst(attributes, attribute => attribute.key === 'http.response.status_code')
	return Array.filter(
		attributes,
		attribute =>
			attribute.value !== span.name &&
			attribute.key !== 'trace.label' &&
			!(failing && Array.contains(HTTP_ATTRIBUTES, attribute.key)) &&
			(attribute.key !== 'error.type' || !Option.exists(status, code => code.value === attribute.value))
	)
}

function urlLabel(url: URL) {
	return `${url.host}${url.pathname}`
}

function httpUrl(value: string) {
	if (!URL.canParse(value)) return undefined
	const url = new URL(value)
	if (url.protocol === 'http:' || url.protocol === 'https:') return url
	return undefined
}

function errorOf(message: string, denied: boolean) {
	return pipe(
		message,
		String.match(/^StatusCode error \((\d{3}) (\w+) (https?:\/\/[^\s)]+)\)$/u),
		Option.match({
			onNone: () => ({
				message,
				title: Boolean.match(denied, {onFalse: Function.constant('Error'), onTrue: Function.constant('Denied')})
			}),
			onSome: parts => {
				const address = parts[3] ?? ''
				const label = pipe(
					httpUrl(address),
					Option.fromUndefinedOr,
					Option.map(urlLabel),
					Option.getOrElse(() => address)
				)
				return {
					message: `${parts[2]} ${label} · ${parts[1]}`,
					title: pipe(
						STATUS,
						Record.get(parts[1] ?? ''),
						Option.getOrElse(() => `HTTP ${parts[1]}`)
					)
				}
			}
		})
	)
}

function spanDetail(span: TraceSpan, attributes: Attributes) {
	const failure = pipe(
		span.error,
		Option.orElse(() => span.exception),
		Option.map(message => errorOf(message, span.status === 'denied'))
	)
	const fields = Array.map(attributesOf(span, attributes), attribute => {
		if (attribute.key === 'url.full') {
			const url = httpUrl(attribute.value)
			if (url !== undefined) return {id: 'attribute:url.full', label: 'URL', url: url.href, value: urlLabel(url)}
		}
		return {id: `attribute:${attribute.key}`, label: attribute.key, url: undefined, value: attribute.value}
	})

	return {
		failed: span.status === 'failed',
		failure,
		fields,
		row: {
			id: 'span',
			line: `${appName(span.service)} · at ${durationOf(span.offsetMs)}`,
			title: span.name,
			trailing: durationOf(span.durationMs)
		} satisfies RowData
	}
}

export type SpanDetail = ReturnType<typeof spanDetail>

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
		}))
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

function layoutOf(trace: TraceTree, focus: Option.Option<SpanLocator>, width: number) {
	const key = Option.map(focus, spanKey)
	const id = Option.getOrUndefined(key)
	const cached = layouts.get(trace)
	if (cached?.focus === id && cached?.width === width) return cached.chart
	const chart = waterfall(trace, key, width)
	layouts.set(trace, {chart, ...Option.match(key, {onNone: () => ({}), onSome: value => ({focus: value})}), width})
	return chart
}

export function logRows(page?: ReturnType<typeof diagnosticOf>) {
	return {
		entries: pipe(
			page,
			Option.fromUndefinedOr,
			Option.flatMap(value => value.present),
			Option.match({
				onNone: Array.empty,
				onSome: result =>
					Array.map(result.logs, log => ({
						failed: log.severity >= 17,
						id: `${log.id}`,
						text: log.message,
						time: clockOf(log.time, 'millisecond')
					}))
			})
		),
		next: page !== undefined && Option.isSome(page.next),
		previous: page !== undefined && Array.isReadonlyArrayNonEmpty(page.history)
	}
}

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
	return {
		chart: layoutOf(trace, focus, options.chartWidth),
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
