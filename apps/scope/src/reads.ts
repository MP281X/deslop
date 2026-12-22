import {
	Array,
	Cause,
	Context,
	DateTime,
	Effect,
	Equal,
	HashSet,
	Layer,
	Option,
	Order,
	Predicate,
	Schema,
	Struct,
	SchemaGetter,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Route} from 'effect/ui'

import {RECONNECTING} from '@deslop/components/format'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {blockingFailure, isDeniedCause, needsSignInCause, liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView, isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {AppName, Runtime, TelemetryError} from '@deslop/runtime/shared/activity'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {History} from '#activity/contract.ts'
import {MetricDetail, MetricLabel, MetricList, MetricQuery} from '#metrics/contract.ts'
import type {DiagnosticQuery, SourceLogQuery, TimelineQuery} from '#telemetry/contract.ts'
import {
	Operation,
	OperationKey,
	OperationTrace,
	Overview,
	RouteQuery,
	RouteRuns,
	SpanId,
	SpanLocator,
	TellingRun,
	TraceId
} from '#telemetry/contract.ts'

export type ScopeReadFailure = typeof ScopeReadFailure.Type
export const ScopeReadFailure = Schema.Union([
	AuthError,
	TelemetryError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

// Live reads reopen on their own. Refusals need an account change and are handled by the shell.
export function readProblem(read: AsyncResult.AsyncResult<unknown, unknown>) {
	if (!AsyncResult.isFailure(read)) return undefined
	if (needsSignInCause(read.cause)) return 'Sign in to continue'
	if (isDeniedCause(read.cause)) return 'Use an account with access to Scope'
	if (isSavedRead(read)) return Option.getOrUndefined(savedNotice(read))
	if (
		Option.exists(
			Cause.findErrorOption(read.cause),
			error =>
				Schema.is(RpcClientError.RpcClientError)(error) && Schema.is(RpcClientError.RpcClientDefect)(error.reason)
		)
	) {
		return 'Update Scope to read this data'
	}
	return RECONNECTING
}

export function paneRead(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	if (Option.isSome(blockingFailure(read))) {
		return PaneRead.Failed({cause: readProblem(read) ?? RECONNECTING, noun})
	}
	return AsyncResult.isInitial(read) ? LOADING : READY
}

export function keptNotice(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return Option.isNone(blockingFailure(read)) ? readProblem(read) : undefined
}

export type Action = typeof Action.Type
// What Scope's toolbar and Back name: Back from a detail. The pages are the section menu's and the sidebar's, never toolbar actions.
export const Action = Schema.Literal('dismissed')

export type RouteSpan = typeof RouteSpan.Type
export const RouteSpan = pipe(
	Schema.TemplateLiteralParser([TraceId, ':', SpanId]),
	Schema.decodeTo(Schema.toType(SpanLocator), {
		decode: SchemaGetter.transform(parts => SpanLocator.make({spanId: parts[2], traceId: parts[0]})),
		encode: SchemaGetter.transform(span => Tuple.make(span.traceId, ':', span.spanId))
	})
)

// The window every figure, list and search reads unless the switch picks another: the last hour.
export const RANGE = '1h' satisfies TimeFrame

const fields = {
	// One app and range for every part of the canvas.
	app: Schema.OptionFromOptionalKey(AppName),
	failures: Schema.OptionFromOptionalKey(Schema.Literal('1')),
	metric: Schema.OptionFromOptionalKey(Schema.String),
	operation: Schema.OptionFromOptionalKey(Schema.String),
	// The window the figures, lists and searches read; none is the last hour.
	range: Schema.OptionFromOptionalKey(Range),
	side: Schema.OptionFromOptionalKey(Runtime),
	// The app of the route or metric open.
	source: Schema.OptionFromOptionalKey(AppName),
	span: Schema.OptionFromOptionalKey(RouteSpan),
	trace: Schema.OptionFromOptionalKey(TraceId)
}

export const ScopeRoute = Route.union({
	Home: Route.make('/', {search: fields}),
	NotFound: Route.make('/*', {search: fields})
})

export type ScopeRoute = typeof ScopeRoute.Type
export type Search = ScopeRoute['search']

// The window the URL reads.
export function rangeOf(search: Search): Range {
	return Option.getOrElse(search.range, () => RANGE)
}

export function canvasSearch(range: Search['range'] = Option.none()): Search {
	return {
		app: Option.none(),
		failures: Option.none(),
		metric: Option.none(),
		operation: Option.none(),
		range,
		side: Option.none(),
		source: Option.none(),
		span: Option.none(),
		trace: Option.none()
	}
}

export function deployPath(app: AppName) {
	return `/?app=${encodeURIComponent(`user:deslop-${app}.service`)}`
}

// Whether the URL opens something beside or over the section: a route, a metric or a run.
export function opened(search: Search) {
	return Option.isSome(search.operation) || Option.isSome(search.metric) || Option.isSome(search.trace)
}

// The app the section narrows to or opens under its row: the URL's own, or the app a link without anything open names, as Deploy's links do.
export function appOf(search: Search) {
	return Option.orElse(search.app, () => Option.filter(search.source, () => !opened(search)))
}

// How deep the URL goes: a section, then a route, a metric or a run, then a run of the route or the span a log was written in.
export function levelOf(search: Search) {
	if (Option.isSome(search.trace) && (Option.isSome(search.operation) || Option.isSome(search.span))) return 2
	return opened(search) ? 1 : 0
}

// The route the URL opens, from the page's overview; a route without a side matches its name on any side, as a notification's link names it.
export function openedRoute(overview: Option.Option<Overview>, search: Search) {
	return Option.gen(function* () {
		const app = yield* Array.findFirst((yield* overview).apps, item => Option.contains(search.source, item.name))
		return {
			app: app.name,
			operation: yield* Array.findFirst(
				app.operations,
				item =>
					Option.contains(search.operation, item.name) &&
					Option.getOrElse(search.side, () => item.runtime) === item.runtime
			)
		}
	})
}

// The route the URL names, once its side is known: from the overview, else from the URL.
export function routeKeyOf(overview: Option.Option<Overview>, search: Search) {
	return Option.map(
		Option.all({
			app: search.source,
			name: search.operation,
			runtime: pipe(
				openedRoute(overview, search),
				Option.map(found => found.operation.runtime),
				Option.orElse(() => search.side)
			)
		}),
		OperationKey.of
	)
}

// What the runs of the route the URL names are read by.
export function routeQueryOf(overview: Option.Option<Overview>, search: Search) {
	return Option.map(routeKeyOf(overview, search), key =>
		RouteQuery.make({...Struct.pick(key, ['app', 'name', 'runtime']), range: rangeOf(search)})
	)
}

// The order a route's kept runs are chosen in: failures first, then the newest.
const recentFirst = pipe(
	Order.flip(Order.Boolean),
	Order.mapInput((trace: OperationTrace) => Option.isSome(trace.failure)),
	Order.combine(Order.mapInput(Order.flip(DateTime.Order), (trace: OperationTrace) => trace.start))
)

// A run's failure without its message.
function placeOf(failure: OperationTrace['failure']) {
	return Option.map(failure, found => ({error: Option.none(), span: found.span}))
}

// What the device keeps for the next launch, all of one range: the routes, the heat strip, the metrics, and the one route's runs and one metric's chart last read. No logs, spans, failure messages or trace labels.
export class SavedScope extends Schema.Class<SavedScope, {readonly brand: unique symbol}>('scope/SavedScope')({
	// Every app over the range, in 60 slots.
	history: Schema.OptionFromOptionalKey(History),
	metric: Schema.OptionFromOptionalKey(MetricDetail),
	metrics: Schema.OptionFromOptionalKey(MetricList),
	overview: Overview,
	range: TimeFrame,
	route: Schema.OptionFromOptionalKey(Schema.Struct({key: OperationKey, runs: RouteRuns}))
}) {
	// The live reads of the route, each read the route doesn't watch kept from the copy before when it is of the same range.
	static keep(
		current: {
			readonly history: Option.Option<History>
			readonly metric: Option.Option<MetricDetail>
			readonly metrics: Option.Option<MetricList>
			readonly overview: Overview
			readonly range: TimeFrame
			readonly route: SavedScope['route']
		},
		previous: Option.Option<SavedScope>
	) {
		const kept = Option.filter(previous, copy => copy.range === current.range)
		return SavedScope.make({
			history: Option.orElse(current.history, () => Option.flatMap(kept, Struct.get('history'))),
			metric: pipe(
				current.metric,
				Option.orElse(() => Option.flatMap(kept, Struct.get('metric'))),
				// Its first ten labels of twenty values each, so one wide metric can't push the copy past its size.
				Option.map(detail =>
					MetricDetail.make(
						Struct.assign(detail, {
							labels: pipe(
								detail.labels,
								Array.take(10),
								Array.map(label => MetricLabel.make({key: label.key, values: Array.take(label.values, 20)}))
							)
						})
					)
				)
			),
			// The first two hundred metrics, failing first as the server orders them.
			metrics: pipe(
				current.metrics,
				Option.orElse(() => Option.flatMap(kept, Struct.get('metrics'))),
				Option.map(list => MetricList.make({metrics: Array.take(list.metrics, 200)}))
			),
			overview: Overview.make({
				apps: Array.map(
					current.overview.apps,
					Struct.evolve({
						operations: Array.map(operation =>
							Operation.make(
								Struct.assign(operation, {
									telling: TellingRun.make(
										Struct.assign(operation.telling, {failure: placeOf(operation.telling.failure)})
									)
								})
							)
						)
					})
				)
			}),
			range: current.range,
			// Its five most telling runs, failures then the newest, in the order the server sent them.
			route: pipe(
				current.route,
				Option.orElse(() => Option.flatMap(kept, Struct.get('route'))),
				Option.map(route => {
					const telling = HashSet.fromIterable(pipe(route.runs.traces, Array.sort(recentFirst), Array.take(5)))
					return {
						key: route.key,
						runs: RouteRuns.make(
							Struct.assign(route.runs, {
								traces: pipe(
									route.runs.traces,
									Array.filter(trace => HashSet.has(telling, trace)),
									Array.map(trace =>
										OperationTrace.make(Struct.assign(trace, {failure: placeOf(trace.failure), label: Option.none()}))
									)
								)
							})
						)
					}
				})
			)
		})
	}

	// The metric a query names, when the copy is of its range.
	static metricOf(copy: SavedScope, query: MetricQuery) {
		return Option.filter(
			copy.metric,
			detail => copy.range === query.range && detail.app === query.app && detail.name === query.name
		)
	}

	// The runs of the route a query names, when the copy is of its range.
	static routeOf(copy: SavedScope, query: RouteQuery) {
		return pipe(
			copy.route,
			Option.filter(route => copy.range === query.range && Equal.equals(route.key, OperationKey.of(query))),
			Option.map(Struct.get('runs'))
		)
	}
}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Scope/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const historyAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'activity.history', range))
	const overviewAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'telemetry.watch', range))
	// Scope's metrics are watched per range, and one metric's detail per app and name.
	const metricAtoms = Atom.family((query: MetricQuery) => liveAtom(shell, Client, 'metrics.read', query))
	const metricsAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'metrics.watch', range))
	const routeAtoms = Atom.family((query: RouteQuery) => liveAtom(shell, Client, 'telemetry.route', query))
	const saved = yield* deviceView(shell, SavedScope, ScopeRoute, (read, route, previous) => {
		if (!ScopeRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route.search)
		const overview = Option.getOrUndefined(read(overviewAtoms(range)))
		if (Predicate.isUndefined(overview)) return Option.none()
		const opening = routeQueryOf(Option.some(overview), route.search)
		const metric = Option.getOrUndefined(Option.all({app: route.search.source, name: route.search.metric}))
		return Option.some(
			SavedScope.keep(
				{
					history: read(historyAtoms(range)),
					metric: Predicate.isUndefined(metric)
						? Option.none()
						: read(metricAtoms(MetricQuery.make({...metric, range}))),
					metrics: read(metricsAtoms(range)),
					overview,
					range,
					route: Option.all({
						key: Option.map(opening, OperationKey.of),
						runs: Option.flatMap(opening, query => read(routeAtoms(query)))
					})
				},
				previous
			)
		)
	})
	return {
		account: shell.account,
		diagnostic: Atom.family((query: DiagnosticQuery) => liveAtom(shell, Client, 'telemetry.diagnostic', query)),
		// Every app over a range as it moves on.
		history: Atom.family((range: TimeFrame) =>
			saved.read(historyAtoms(range), copy => (copy.range === range ? copy.history : Option.none()))
		),
		metric: Atom.family((query: MetricQuery) =>
			saved.read(metricAtoms(query), copy => SavedScope.metricOf(copy, query))
		),
		metrics: Atom.family((range: TimeFrame) =>
			saved.read(metricsAtoms(range), copy => (copy.range === range ? copy.metrics : Option.none()))
		),
		overview: Atom.family((range: TimeFrame) =>
			saved.read(overviewAtoms(range), copy => (copy.range === range ? Option.some(copy.overview) : Option.none()))
		),
		// The runs of one route over a range.
		route: Atom.family((query: RouteQuery) => saved.read(routeAtoms(query), copy => SavedScope.routeOf(copy, query))),
		savedSignOut: () => registry.get(saved.signOut),
		sourceLogs: Atom.family((query: SourceLogQuery) => liveAtom(shell, Client, 'telemetry.errors', query)),
		trace: Atom.family((query: TimelineQuery) => liveAtom(shell, Client, 'telemetry.trace', query))
	}
})

export class ScopeReads extends Context.Service<ScopeReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/scope/reads/ScopeReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// Scope's own part of what a host mounts on: its reads.
export const layerScope = ScopeReads.layer
