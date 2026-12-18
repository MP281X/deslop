import {Array, Equal, Function, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {Range} from '@deslop/components/range'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {
	Action,
	ScopeRoute,
	appOf,
	levelOf,
	opened,
	sectionOf,
	sectionSearch,
	ListOverview,
	ScopeReadFailure
} from '#reads'

import {History} from '#activity/contract.ts'
import {Section} from '#activity/shared.ts'
import {MetricDetail, MetricList} from '#metrics/contract.ts'
import {AppName, OperationKey, SpanId, SpanLocator, TimelineQuery, TraceId, TraceRead} from '#telemetry/contract.ts'
import type {Runtime} from '#telemetry/contract.ts'
import {DiagnosticStates, DiagnosticUpdate, LogScope, diagnosticReads} from '#telemetry/screen.ts'

export const SIDES: Record<Runtime, string> = {mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

// The URL a route's row opens: its run, the route's runs one Back behind it; the section and its open app stay.
export function select(search: Search, selection: Selection) {
	return {
		...search,
		metric: Option.none(),
		operation: Option.some(selection.operation.name),
		// A runtime Scope could not tell is no side, so the address never says `side=unknown`.
		side: Option.liftPredicate(selection.operation.runtime, runtime => runtime !== 'unknown'),
		source: Option.some(selection.operation.app),
		span: selection.spanId,
		trace: selection.traceId
	} satisfies Search
}

// A run of the route open, from its runs.
export function traceSearch(search: Search, id: TraceId): Search {
	return {...search, span: Option.none(), trace: Option.some(id)}
}

// The run a log line was written in, with its span open when it names one.
export function logSearch(search: Search, target: {span: Option.Option<SpanId>; trace: TraceId}): Search {
	return {
		...search,
		// The app the logs were narrowed to stays, so Back lands on the same lines.
		app: appOf(search),
		metric: Option.none(),
		operation: Option.none(),
		side: Option.none(),
		source: Option.none(),
		span: Option.map(target.span, spanId => SpanLocator.make({spanId, traceId: target.trace})),
		trace: Option.some(target.trace)
	}
}

export function routeDepth(route: ScopeRoute) {
	if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
	if (Option.isSome(route.search.span) && Option.isNone(route.search.trace)) return undefined
	return levelOf(route.search)
}

// Back from a run of a route lands on the route's runs, from a span on its whole run, else on the section with its open app.
export function parentSearch(search: Search, options: {readonly dismissed: boolean}): Search {
	if (!options.dismissed && Option.isSome(search.trace) && Option.isSome(search.operation)) {
		return {...search, span: Option.none(), trace: Option.none()}
	}
	if (!options.dismissed && Option.isSome(search.trace) && Option.isSome(search.span)) {
		return {...search, span: Option.none()}
	}
	return {...sectionSearch(sectionOf(search), search.range), app: appOf(search)}
}

// The Overview with an app's routes open under its row, or closed again; another app's close.
export function appSearch(search: Search, app: AppName): Search {
	return {
		...search,
		app: Option.filter(Option.some(app), name => !Option.contains(appOf(search), name)),
		source: Option.filter(search.source, () => opened(search))
	}
}

export type ActiveOperation = {
	app: ListOverview['apps'][number]
	operation: ListOverview['apps'][number]['operations'][number]
}

// A deliberate route or run stays selected even when its rows are outside the hour; a route without a side matches its name on any side, as a notification's link names it.
export function selectionOf(overview: Option.Option<ListOverview>, search: Search) {
	const requested = search.trace
	const activeOperation = Option.flatMap(Option.all({app: search.source, name: search.operation}), key =>
		pipe(
			Option.getOrUndefined(overview)?.apps ?? [],
			Array.findFirst(candidate => candidate.name === key.app),
			Option.flatMap(app =>
				pipe(
					app.operations,
					Array.findFirst(
						operation =>
							operation.name === key.name &&
							(Option.isNone(search.side) || Option.contains(search.side, operation.runtime))
					),
					Option.map(operation => ({app, operation}) satisfies ActiveOperation)
				)
			)
		)
	)
	const activeKey = pipe(
		activeOperation,
		Option.map(active =>
			OperationKey.make({app: active.app.name, name: active.operation.name, runtime: active.operation.runtime})
		),
		Option.orElse(() =>
			Option.map(Option.all({app: search.source, name: search.operation}), key =>
				OperationKey.of({...key, runtime: Option.getOrElse(search.side, Function.constant('unknown' as const))})
			)
		)
	)
	const listed = Option.flatMap(activeOperation, active =>
		Array.findFirst(active.operation.traces, trace => Option.contains(requested, trace.id))
	)
	return {
		activeKey,
		activeOperation,
		activeTrace: Option.map(requested, id => ({id, summary: listed})),
		pickedSpan: Option.filter(search.span, () => Option.isSome(requested))
	}
}

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
export type HistoryRead = typeof HistoryRead.Type
export const HistoryRead = AsyncResult.Schema({error: ScopeReadFailure, success: History})
export type OverviewRead = typeof OverviewRead.Type
export const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: ListOverview})
export type MetricDetailRead = typeof MetricDetailRead.Type
export const MetricDetailRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricDetail})
export type MetricListRead = typeof MetricListRead.Type
export const MetricListRead = AsyncResult.Schema({error: ScopeReadFailure, success: MetricList})
export type TimelineResult = typeof TimelineResult.Type
export const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The Effect UI model, which updates apply by spreading records.
export const Model = Schema.Struct({
	account: AccountRead,
	// Whether the detail column is drawn beside the list with nothing chosen, so it shows the first route needing a look.
	besideShown: Schema.Boolean,
	diagnostics: DiagnosticStates,
	// Every app over the range chosen, in 60 slots.
	history: HistoryRead,
	// Whether the verdict shows what needs a look under it; it starts open, so a failure is one tap away.
	lookOpen: Schema.Boolean,
	// The metric the URL names, with the range it was read for.
	metric: Schema.OptionFromOptionalKey(
		Schema.Struct({app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead})
	),
	metrics: MetricListRead,
	overview: OverviewRead,
	// Whether an Overview has answered since the page opened: until then the header's controls wait, so they don't jump left as a route opens beside; a reload over another range keeps them, and the focus on them, in place.
	overviewAnswered: Schema.Boolean,
	// When the Overview last answered live, which its header says once it stops.
	overviewAt: Schema.Option(Schema.DateTimeUtc),
	route: ScopeRoute,
	savedSignOut: Schema.Boolean,
	trace: Schema.OptionFromOptionalKey(Schema.Struct({id: TraceId, result: TimelineResult})),
	tracePageIndex: Schema.Natural
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead, savedSignOut: Schema.Boolean},
	Action: {id: Action},
	// The runs of the route whose run is shown, from the end of that run.
	AllRuns: {},
	// An app's logs or metrics, from its row on the Overview.
	AppSection: {app: AppName, section: Section},
	Back: {},
	BesideShown: {visible: Schema.Boolean},
	Diagnostic: DiagnosticUpdate.fields,
	History: {range: TimeFrame, result: HistoryRead},
	LogPage: {scope: LogScope},
	LogTarget: {span: Schema.Option(SpanId), trace: TraceId},
	Metric: {app: AppName, name: Schema.String},
	MetricRead: {app: AppName, name: Schema.String, range: TimeFrame, result: MetricDetailRead},
	Metrics: {range: TimeFrame, result: MetricListRead},
	OpenLink: {url: Schema.String},
	Overview: {range: TimeFrame, result: OverviewRead},
	// Every app or one from the Logs and Metrics pick menu.
	PickApp: {app: Schema.Option(AppName)},
	// Another span from the range menu: every figure, list and search reads it.
	PickRange: {range: Range},
	Route: {route: ScopeRoute},
	// A route's row: its telling run, the route's runs one Back behind it.
	RouteRun: {operation: OperationKey, trace: TraceId},
	// A section from the web's sidebar or the iPhone's section menu.
	Section: {section: Section},
	// An app's row on the Overview: its routes open under it, or close.
	ToggleApp: {app: AppName},
	ToggleLook: {},
	Trace: {id: TraceId},
	TracePage: {page: Schema.Natural},
	TraceRead: {query: TimelineQuery, result: TimelineResult}
})

// The selection, its trace and the trace's read and diagnostics, from the URL or, beside an Overview with nothing chosen, the route it shows.
export function traceReadsOf(model: Model, search: Search = model.route.search) {
	const selected = selectionOf(AsyncResult.value(model.overview), search)
	const id = Predicate.isUndefined(routeDepth(model.route))
		? Option.none<TraceId>()
		: Option.map(selected.activeTrace, Struct.get('id'))
	const read = pipe(
		model.trace,
		Option.filter(trace => Option.contains(id, trace.id)),
		Option.match({onNone: () => AsyncResult.initial(), onSome: trace => trace.result})
	)
	return {diagnostics: diagnosticReads(AsyncResult.value(read), model.diagnostics), id, read, selected}
}

export function scopeNavigation() {
	return workspaceNavigation(
		ScopeRoute,
		route => Option.fromUndefinedOr(routeDepth(route)),
		(previous, target) =>
			routeDepth(previous) === routeDepth(target) &&
			sectionOf(previous.search) === sectionOf(target.search) &&
			Equal.equals(appOf(previous.search), appOf(target.search)) &&
			Equal.equals(previous.search.metric, target.search.metric) &&
			Equal.equals(previous.search.source, target.search.source) &&
			Equal.equals(previous.search.operation, target.search.operation) &&
			Equal.equals(previous.search.side, target.search.side) &&
			Equal.equals(previous.search.trace, target.search.trace)
	)
}
