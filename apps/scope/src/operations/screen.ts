import {Equal, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {UiSchema} from 'effect/ui'

import {Range} from '@deslop/components/range'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AppName} from '@deslop/runtime/shared/activity'
import type {Runtime} from '@deslop/runtime/shared/activity'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import type {Search} from '#reads'
import {Place, ScopeReadFailure, ScopeRoute, canvasSearch, levelOf, routeKeyOf} from '#reads'

import {History} from '#activity/contract.ts'
import {
	OperationKey,
	Overview,
	RouteQuery,
	RouteRuns,
	RouteTrend,
	TimelineQuery,
	TraceId,
	TraceRead,
	TrendQuery
} from '#telemetry/contract.ts'

export const SIDES: Record<Runtime, string> = {mobile: 'iOS', server: 'Server', unknown: '', web: 'Web'}

export type Selection = {operation: OperationKey; spanId: Search['span']; traceId: Search['trace']}

// The URL of a run of a route: the page of its app, with the route's own chart.
export function select(search: Search, selection: Selection): Search {
	return {
		...canvasSearch(search.range),
		app: Option.some(selection.operation.app),
		operation: Option.some(selection.operation.name),
		// Said even where Scope could not tell it, as another side can have a route of the same name.
		side: Option.some(selection.operation.runtime),
		span: selection.spanId,
		trace: selection.traceId
	}
}

// Another run on the same page.
export function traceSearch(search: Search, id: TraceId): Search {
	return {...search, span: Option.none(), trace: Option.some(id)}
}

export function routeDepth(route: ScopeRoute) {
	if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
	if (Option.isSome(route.search.span) && Option.isNone(route.search.trace)) return undefined
	return levelOf(route.search)
}

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
export type HistoryRead = typeof HistoryRead.Type
export const HistoryRead = AsyncResult.Schema({error: ScopeReadFailure, success: History})
export type OverviewRead = typeof OverviewRead.Type
export const OverviewRead = AsyncResult.Schema({error: ScopeReadFailure, success: Overview})
export type RouteRunsRead = typeof RouteRunsRead.Type
export const RouteRunsRead = AsyncResult.Schema({error: ScopeReadFailure, success: RouteRuns})
export type TimelineResult = typeof TimelineResult.Type
export const TimelineResult = AsyncResult.Schema({error: ScopeReadFailure, success: TraceRead})

export type TrendsRead = typeof TrendsRead.Type
export const TrendsRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(RouteTrend)})

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The Effect UI model, which updates apply by spreading records.
export const Model = Schema.Struct({
	account: AccountRead,
	// Whether every route of the app is listed, on the surface that cuts a long list short.
	allRoutes: Schema.Boolean,
	// Whether every step of a long run is shown.
	allSteps: Schema.Boolean,
	// Every app over the range chosen, in 60 slots.
	history: HistoryRead,
	// The app the page opened on, kept while others come to need a look too.
	home: Schema.OptionFromOptionalKey(AppName),
	// The apps as they stand in the list and the sidebar, sorted when a range's figures land and kept while they move, so no app slides from under a finger.
	order: Schema.Array(AppName),
	overview: OverviewRead,
	route: ScopeRoute,
	// The runs of the route the URL names, with what they were read for.
	runs: Schema.OptionFromOptionalKey(Schema.Struct({query: RouteQuery, result: RouteRunsRead})),
	savedSignOut: Schema.Boolean,
	// The bar of the page's chart under a sliding finger, by its slot's number: lifting it there opens the run behind.
	slid: Schema.OptionFromOptionalKey(Schema.Int),
	// The bar asked for last, by its slot's number: a slower answer for one before it says nothing.
	sought: Schema.OptionFromOptionalKey(Schema.Int),
	// The run shown, with the route it is of.
	trace: Schema.OptionFromOptionalKey(
		Schema.Struct({id: TraceId, result: TimelineResult, route: Schema.OptionFromOptionalKey(OperationKey)})
	),
	// The small charts of one app's routes, on the surface that draws them.
	trends: Schema.OptionFromOptionalKey(Schema.Struct({query: TrendQuery, result: TrendsRead}))
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead, savedSignOut: Schema.Boolean},
	AllRoutes: {},
	AllSteps: {},
	// From a route or a run to its app's own page, and from there to the list.
	Back: {},
	// The run behind the bar tapped, none once it left the range, for the page the tap was on.
	Behind: {at: Schema.Int, from: ScopeRoute, id: Schema.Option(TraceId)},
	History: {range: TimeFrame, result: HistoryRead},
	OpenLink: {url: Schema.String},
	Overview: {range: TimeFrame, result: OverviewRead},
	// A bar of the page's chart, by its slot's number.
	PickBar: {at: Schema.Int},
	// Another span from the range menu: every figure reads it.
	PickRange: {range: Range},
	// One app or every one, from the sidebar or the list of them.
	Place: {place: Place},
	// The range picked, with where it starts by the clock.
	Ranged: {from: DateTimeUtcFromFiniteMillis, range: Range},
	Route: {route: ScopeRoute},
	RouteRead: {query: RouteQuery, result: RouteRunsRead},
	// A route's row: its telling run.
	RouteRun: {operation: OperationKey, trace: TraceId},
	// A finger slid to a bar, none once it lifts.
	Slide: {at: Schema.Option(Schema.Int)},
	TraceRead: {query: TimelineQuery, result: TimelineResult},
	Trends: {query: TrendQuery, result: TrendsRead}
})

// The run the page shows, by its URL, with its read.
export function tracedOf(model: Model, search: Search) {
	const id = Predicate.isUndefined(routeDepth(model.route)) ? Option.none<TraceId>() : search.trace
	return {
		id,
		key: routeKeyOf(AsyncResult.value(model.overview), search),
		read: pipe(
			model.trace,
			Option.filter(trace => Option.contains(id, trace.id)),
			Option.match({onNone: () => AsyncResult.initial(), onSome: Struct.get('result')})
		),
		span: Option.filter(search.span, () => Option.isSome(search.trace))
	}
}

// Whether the run held is of the route the page tells of by itself, so it stands while that route's newer run is read.
export function standsIn(model: Model, route: Option.Option<OperationKey>) {
	return (
		Option.isNone(model.route.search.trace) &&
		Option.exists(model.trace, held => Option.isSome(route) && Equal.equals(held.route, route))
	)
}

// What a page is of, whatever its range.
function standingOf(search: Search) {
	return Struct.pick(search, ['app', 'everything', 'operation', 'side', 'trace'])
}

export function scopeNavigation() {
	return workspaceNavigation(
		ScopeRoute,
		route => Option.fromUndefinedOr(routeDepth(route)),
		(previous, target) =>
			routeDepth(previous) === routeDepth(target) &&
			Equal.equals(standingOf(previous.search), standingOf(target.search))
	)
}
