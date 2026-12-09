import {Array, Equal, Option, Schema, String, pipe, DateTime, Order} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import type {ToolbarActionOptions} from '@deslop/components/model'
import type {PaneRead} from '@deslop/components/panes'
import type {RowData} from '@deslop/components/row'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {compactCountFormat, durationOf} from '@deslop/runtime/shared/format'
import {Account} from '@deslop/runtime/shared/schema'
import {TimeFrame, TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {ScopeRoute, levelOf, openingApp, rangeOf, ListOverview, ScopeReadFailure} from '#reads'

import {Activity} from '#activity/contract.ts'
import type {MetricDetail, MetricList} from '#metrics/contract.ts'
import {AppName, Operation, Runtime, SpanId, TraceId, SpanLocator, TraceRead} from '#telemetry/contract.ts'
import {DiagnosticStates, DiagnosticUpdate, LogDirection, LogScope, diagnosticReads} from '#telemetry/screen.ts'

export const SIDES: Record<Runtime, string> = {mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type OperationKey = typeof OperationKey.Type
const OperationKey = Schema.Struct({app: AppName, name: Operation.fields.name, runtime: Runtime})
export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

export function directorySource(search: Search) {
	if (Option.isSome(search.all)) return Option.none<AppName>()
	return search.source
}

// The URL a selection produces in the given pane; a pick keeps the pane it was made in and the page's time frame.
export function select(search: Search, selection: Selection, pane: Option.Option.Value<Search['pane']>) {
	return {
		all: Option.isNone(directorySource(search)) ? Option.some('1' as const) : Option.none(),
		metric: Option.none(),
		operation: Option.some(selection.operation.name),
		pane: Option.some(pane),
		range: search.range,
		side: Option.some(selection.operation.runtime),
		source: Option.some(selection.operation.app),
		span: selection.spanId,
		trace: selection.traceId
	} satisfies Search
}

export function logSearch(search: Search, target: {span: Option.Option<SpanId>; trace: TraceId}): Search {
	return {
		...search,
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.some(Option.isSome(target.span) ? ('Span' as const) : ('Trace' as const)),
		side: Option.none(),
		span: Option.map(target.span, spanId => ({spanId, traceId: target.trace})),
		trace: Option.some(target.trace)
	}
}

// The filter knows which app the operation belongs to even when All is selected.
export function sourceSearch(search: Search, source: Option.Option<AppName>) {
	if (Equal.equals(directorySource(search), source)) return search
	return {
		all: Option.isNone(source) ? Option.some('1' as const) : Option.none(),
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.some('Operations' as const),
		range: search.range,
		side: Option.none(),
		source,
		span: Option.none(),
		trace: Option.none()
	} satisfies Search
}

export function routeDepth(route: ScopeRoute) {
	if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
	if (Option.isSome(route.search.span) && Option.isNone(route.search.trace)) return undefined
	return levelOf(route.search)
}

export function parentSearch(search: Search, options: {readonly dismissed: boolean}) {
	if (!options.dismissed && Option.isSome(search.trace) && Option.isSome(search.span)) {
		return {...search, pane: Option.some('Trace' as const), span: Option.none()}
	}
	return {
		...search,
		metric: Option.none(),
		operation: Option.none(),
		pane: Option.some('Operations' as const),
		side: Option.none(),
		span: Option.none(),
		trace: Option.none()
	}
}

export type ActiveOperation = {
	app: ListOverview['apps'][number]
	operation: ListOverview['apps'][number]['operations'][number]
}

// One app's operations, in the overview's order: failing first, then most recently seen.
function operationsOf(overview: ListOverview, source: Option.Option<AppName>) {
	return pipe(
		overview.apps,
		Array.filter((app: ListOverview['apps'][number]) => Option.isNone(source) || Option.contains(source, app.name)),
		Array.flatMap((app: ListOverview['apps'][number]) => Array.map(app.operations, operation => ({app, operation}))),
		Array.sortWith(row => row.operation.failures > 0, Order.flip(Order.Boolean))
	)
}

// A quiet frame is not a missing trace: retain explicit URL ids for the detail reader; defaults apply only without a trace id.
export function selectionOf(overview: Option.Option<ListOverview>, search: Search, opened: Option.Option<AppName>) {
	const requested = Option.map(search.trace, id => TraceId.make(String.toLowerCase(id)))
	const selection = Option.map(
		Option.all({app: Option.orElse(search.source, () => opened), name: search.operation, runtime: search.side}),
		operation => ({operation, spanId: search.span, traceId: search.trace}) satisfies Selection
	)
	const source = pipe(
		search.source,
		Option.orElse(() =>
			Option.filter(
				opened,
				name =>
					Option.isSome(requested) || Array.some(Option.getOrUndefined(overview)?.apps ?? [], app => app.name === name)
			)
		),
		Option.orElse(() => Option.flatMap(overview, openingApp))
	)
	const activeOperation = pipe(
		Option.map(selection, selected => selected.operation),
		Option.flatMap(key => {
			const chosen = Option.getOrUndefined(
				Array.findFirst(Option.getOrUndefined(overview)?.apps ?? [], candidate => candidate.name === key.app)
			)
			if (chosen === undefined) return Option.none<ActiveOperation>()
			return pipe(
				chosen.operations,
				Array.findFirst(operation => operation.runtime === key.runtime && operation.name === key.name),
				Option.map(operation => ({app: chosen, operation}))
			)
		}),
		Option.filter(active => Option.isNone(directorySource(search)) || Option.contains(source, active.app.name)),
		Option.orElse(() =>
			Option.isSome(requested)
				? Option.none<ActiveOperation>()
				: pipe(
						overview,
						Option.filter(() => Option.isNone(search.operation)),
						Option.flatMap(current => Array.head(operationsOf(current, directorySource(search))))
					)
		)
	)
	// A deliberate operation or trace stays selected even if its rows are outside this time frame.
	const activeKey = pipe(
		activeOperation,
		Option.map(active => ({app: active.app.name, name: active.operation.name, runtime: active.operation.runtime})),
		Option.orElse(() => Option.map(selection, selected => selected.operation))
	)
	const listed = Option.flatMap(activeOperation, active =>
		Option.match(requested, {
			onNone: () => Array.head(active.operation.traces),
			onSome: id => Array.findFirst(active.operation.traces, trace => trace.id === id)
		})
	)

	return {
		activeKey,
		activeOperation,
		activeTrace: pipe(
			requested,
			Option.orElse(() => Option.map(listed, trace => trace.id)),
			Option.map(id => ({id, summary: listed}))
		),
		pickedSpan: pipe(
			search.span,
			Option.filter(() => Option.isSome(requested)),
			Option.map(span => ({
				spanId: SpanId.make(String.toLowerCase(span.spanId)),
				traceId: TraceId.make(String.toLowerCase(span.traceId))
			}))
		),
		source
	}
}

export function operationId(key: OperationKey) {
	return `operation:${key.app}:${key.runtime}:${key.name}`
}

export function problemDot(reason: string, options: {readonly failed: boolean}) {
	if (options.failed) return Option.some({reason, status: 'error' as const})
	return Option.none()
}

// One row per operation of the chosen app, with the id its selection carries and the failure a hover names.
export function operationRows(overview: Option.Option<ListOverview>, source: Option.Option<AppName>) {
	return pipe(
		overview,
		Option.map(value => operationsOf(value, source)),
		Option.getOrElse(Array.empty),
		Array.map(entry => {
			const key = {app: entry.app.name, name: entry.operation.name, runtime: entry.operation.runtime}
			const side = SIDES[entry.operation.runtime]
			const count = compactCountFormat.format(entry.operation.count)
			const failure = pipe(
				entry.operation.traces,
				Array.findFirst(trace => Option.isSome(trace.failure)),
				Option.flatMap(trace => trace.failure)
			)
			const reason = Option.match(failure, {
				onNone: () => `${compactCountFormat.format(entry.operation.failures)} failed`,
				onSome: error => `Failed in ${error.span}`
			})
			return {
				count: `${compactCountFormat.format(entry.operation.failures)} / ${count}`,
				failed: entry.operation.failures > 0,
				failures: compactCountFormat.format(entry.operation.failures),
				hint: Option.match(failure, {
					onNone: () => reason,
					onSome: error =>
						Option.match(error.error, {onNone: () => reason, onSome: message => `${reason} · ${message}`})
				}),
				item: {
					id: operationId(key),
					line: entry.operation.failures > 0 ? reason : side,
					overline: Option.none(),
					problem: Option.none(),
					summary: Option.none(),
					title: entry.operation.name,
					trailing: Option.none()
				} satisfies RowData,
				key,
				latency: durationOf(entry.operation.p50Ms),
				runs: count
			}
		})
	)
}

// How the operations pane stands: waiting for the first read, failed with nothing kept, or ready. A failed refresh keeps what the pane shows, and the read reopens by itself.
export function listReadOf(read: AsyncResult.AsyncResult<unknown, unknown>) {
	const failure = blockingFailure(read)
	if (Option.exists(failure, needsSignInCause)) {
		return {loading: false, problem: Option.some('Signing in…'), retry: false} satisfies PaneRead
	}
	if (Option.exists(failure, isDeniedCause)) {
		return {loading: false, problem: Option.some('Access denied'), retry: false} satisfies PaneRead
	}
	if (Option.isSome(failure)) {
		return {loading: false, problem: Option.some('Couldn’t load operations'), retry: true} satisfies PaneRead
	}
	return {
		loading: Option.isNone(AsyncResult.value(read)),
		problem: Option.none<string>(),
		retry: false
	} satisfies PaneRead
}

// What a native list's selection asks for: Back once it holds nothing, else the operation whose row it names.
export function chosenOperation(id: string, operations: ReturnType<typeof operationRows>) {
	return pipe(
		operations,
		Array.findFirst(row => row.item.id === id),
		Option.map(row => Message.Operation({operation: row.key}))
	)
}

// The apps the picker offers, the chosen one marked.
export function appChoices(knownSources: readonly AppName[], source: Option.Option<AppName>) {
	return Array.map(
		[...knownSources, ...Option.toArray(Option.filter(source, name => !Array.contains(knownSources, name)))],
		name => ({active: Option.contains(source, name), id: `app:${name}`, name})
	)
}

export const COPY_MENU = {
	id: 'trace-menu',
	label: 'Trace options',
	menu: [{id: 'copy-trace', label: 'Copy trace link'}],
	symbol: 'ellipsis'
} satisfies ToolbarActionOptions

export const OVERVIEW_NOTICE = {failed: 'Couldn’t load operations', stale: 'Couldn’t refresh operations'}
export const ACTIVITY_NOTICE = {failed: 'Couldn’t load activity', stale: 'Couldn’t refresh activity'}

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
const ActivityRead = AsyncResult.Schema({error: ScopeReadFailure, success: Activity})
const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: ListOverview})
const MetricDetailRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricDetail})
const MetricListRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricList})
const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

export type Model = typeof Model.Type
export const Model = Schema.Struct({
	account: AccountRead,
	activity: ActivityRead,
	// The range the activity was read for, which stays on the board until the chosen range answers.
	activityRange: TimeFrame,
	chartWidth: Schema.Finite,
	diagnostics: DiagnosticStates,
	knownSources: Schema.Array(AppName),
	// The metric the URL names, with the range it was read for.
	metric: Schema.OptionFromOptionalKey(
		Schema.Struct({app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead})
	),
	metrics: MetricListRead,
	opened: Schema.Option(AppName),
	overview: OverviewRead,
	route: ScopeRoute,
	savedSignOut: Schema.Boolean,
	trace: Schema.OptionFromOptionalKey(Schema.Struct({id: TraceId, result: TimelineResult}))
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead, savedSignOut: Schema.Boolean},
	Action: {id: Schema.String},
	Activity: {range: TimeFrame, result: ActivityRead},
	Back: {},
	Diagnostic: DiagnosticUpdate.fields,
	LogPage: {direction: LogDirection, scope: LogScope},
	LogTarget: {span: Schema.Option(SpanId), trace: TraceId},
	Metric: {app: AppName, name: Schema.String},
	MetricRead: {app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead},
	Metrics: {range: TimeFrame, result: MetricListRead},
	OpenLink: {url: Schema.String},
	Operation: {operation: OperationKey},
	Overview: {range: TimeFrame, result: OverviewRead},
	Resize: {width: Schema.Finite},
	Route: {route: ScopeRoute},
	Span: {locator: SpanLocator},
	Trace: {id: TraceId},
	TraceRead: {id: TraceId, result: TimelineResult}
})

export function selectionFor(model: Model) {
	return selectionOf(AsyncResult.value(model.overview), model.route.search, model.opened)
}

export function pickedTraceOf(model: Model) {
	if (routeDepth(model.route) === undefined) return Option.none<TraceId>()
	return Option.map(selectionFor(model).activeTrace, trace => trace.id)
}

export function traceReadOf(model: Model) {
	const id = pickedTraceOf(model)
	return pipe(
		model.trace,
		Option.filter(trace => Option.contains(id, trace.id)),
		Option.match({onNone: () => AsyncResult.initial(), onSome: trace => trace.result})
	)
}

export function diagnosticsFor(model: Model) {
	return diagnosticReads(AsyncResult.value(traceReadOf(model)), selectionFor(model).pickedSpan, model.diagnostics)
}

export function searchForRange(model: Model, range: TimeFrame, now: DateTime.Utc) {
	const cutoff = DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range])
	const current: Search = model.route.search
	if (Option.isSome(current.trace)) return {...current, range: Option.some(range)}

	if (
		Option.exists(
			selectionFor(model).activeTrace,
			trace => !Option.exists(trace.summary, summary => DateTime.isLessThan(summary.start, cutoff))
		)
	) {
		return {...current, range: Option.some(range)}
	}
	return {
		...current,
		pane: Option.map(current.pane, pane => (pane === 'Operations' ? pane : ('Traces' as const))),
		range: Option.some(range),
		span: Option.none(),
		trace: Option.none()
	}
}

export function scopeNavigation() {
	return workspaceNavigation(
		ScopeRoute,
		route => Option.fromUndefinedOr(routeDepth(route)),
		(previous, target) =>
			routeDepth(previous) === routeDepth(target) &&
			rangeOf(previous.search) === rangeOf(target.search) &&
			Equal.equals(previous.search.all, target.search.all) &&
			Equal.equals(previous.search.metric, target.search.metric) &&
			(Option.isNone(previous.search.source) || Equal.equals(previous.search.source, target.search.source)) &&
			Equal.equals(previous.search.operation, target.search.operation) &&
			Equal.equals(previous.search.side, target.search.side) &&
			Equal.equals(previous.search.trace, target.search.trace)
	)
}
