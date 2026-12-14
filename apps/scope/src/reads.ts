import {
	Array,
	Cause,
	Context,
	DateTime,
	Effect,
	Function,
	Layer,
	Option,
	Order,
	Schema,
	Struct,
	SchemaGetter,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {blockingFailure, isDeniedCause, needsSignInCause, liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView, isSavedRead, savedNotice} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import type {MetricQuery} from '#metrics/contract.ts'
import type {DiagnosticQuery, SourceLogQuery} from '#telemetry/contract.ts'
import {
	AppName,
	Operation,
	OperationTrace,
	Overview,
	Runtime,
	SpanId,
	SpanLocator,
	TelemetryError,
	TraceId
} from '#telemetry/contract.ts'

export type ScopeReadFailure = typeof ScopeReadFailure.Type
export const ScopeReadFailure = Schema.Union([
	AuthError,
	TelemetryError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

// Only a live, successful read can establish that a list is empty. A sign-in on its way or a refusal is no failure Retry answers.
export function paneRead(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	const failure = blockingFailure(read)
	if (Option.exists(failure, needsSignInCause)) return PaneRead.Failed({message: 'Signing in…', retry: false})
	if (Option.exists(failure, isDeniedCause)) return PaneRead.Failed({message: 'Access denied', retry: false})
	if (Option.isSome(failure)) return PaneRead.Failed({message: `Couldn’t Load ${noun}`, retry: true})
	return AsyncResult.isInitial(read) ? LOADING : READY
}

export function keptNotice(read: AsyncResult.AsyncResult<unknown, unknown>, noun: string) {
	if (isSavedRead(read)) return Option.getOrUndefined(savedNotice(read))
	if (AsyncResult.isFailure(read) && Option.isNone(blockingFailure(read))) return `Couldn’t refresh ${noun}`
	return undefined
}

export type Action = typeof Action.Type
// What Scope's toolbar and Back name: copying the trace's link, Back from a detail, all apps or one, a range, or a run of the operation.
export const Action = Schema.Union([
	Schema.Literals(['copy-trace', 'dismissed', 'all-apps']),
	Schema.TemplateLiteralParser(['app:', AppName]),
	Schema.TemplateLiteralParser(['range:', TimeFrame]),
	Schema.TemplateLiteralParser(['trace:', TraceId])
])

export type RouteSpan = typeof RouteSpan.Type
export const RouteSpan = pipe(
	Schema.TemplateLiteralParser([TraceId, ':', SpanId]),
	Schema.decodeTo(Schema.toType(SpanLocator), {
		decode: SchemaGetter.transform(parts => SpanLocator.make({spanId: parts[2], traceId: parts[0]})),
		encode: SchemaGetter.transform(span => Tuple.make(span.traceId, ':', span.spanId))
	})
)

const fields = {
	all: Schema.OptionFromOptionalKey(Schema.Literal('1')),
	metric: Schema.OptionFromOptionalKey(Schema.String),
	operation: Schema.OptionFromOptionalKey(Schema.String),
	pane: Schema.OptionFromOptionalKey(Schema.Literals(['Operations', 'Traces', 'Trace', 'Span'])),
	range: Schema.OptionFromOptionalKey(TimeFrame),
	side: Schema.OptionFromOptionalKey(Runtime),
	source: Schema.OptionFromOptionalKey(AppName),
	span: Schema.OptionFromOptionalKey(RouteSpan),
	trace: Schema.OptionFromOptionalKey(TraceId),
	// What the list shows besides the operations: the metrics or the log search, whose text stays out of the URL.
	view: Schema.OptionFromOptionalKey(Schema.Literals(['metrics', 'logs']))
}

export const ScopeRoute = Route.union({
	Home: Route.make('/', {search: fields}),
	NotFound: Route.make('/*', {search: fields})
})

export type ScopeRoute = typeof ScopeRoute.Type
export type Search = ScopeRoute['search']

export function rangeOf(search: Search) {
	return Option.getOrElse(search.range, Function.constant('24h' as const))
}

// What the list shows: the URL's view, or the metrics beside a metric a link opened without one.
export function viewOf(search: Search) {
	return Option.getOrElse(search.view, () =>
		Option.isSome(search.metric) ? ('metrics' as const) : ('operations' as const)
	)
}

// The URL a choice of view produces: the list pane is the operations', so another view drops it.
export function viewSearch(search: Search, view: ReturnType<typeof viewOf>): Search {
	if (view === 'operations') return {...search, metric: Option.none(), view: Option.none()}
	return {
		...search,
		metric: view === 'metrics' ? search.metric : Option.none(),
		pane: Option.filter(search.pane, pane => pane !== 'Operations'),
		view: Option.some(view)
	}
}

// Whether the URL asks for the list of operations, which the home's icon opens: the list pane, or only an app to list, as Deploy's Traces link names.
export function listedOf(search: Search) {
	if (Option.isSome(search.metric) || Option.isSome(search.operation) || Option.isSome(search.trace)) return false
	return Option.contains(search.pane, 'Operations') || (Option.isNone(search.pane) && Option.isSome(search.source))
}

// How deep the URL goes: the list, then a metric or an operation's traces or a trace, then a span.
export function levelOf(search: Search) {
	if (Option.isSome(search.span)) return 2
	if (
		Option.isSome(search.metric) ||
		Option.exists(search.pane, pane => pane !== 'Operations') ||
		Option.isSome(search.operation) ||
		Option.isSome(search.trace)
	) {
		return 1
	}
	return 0
}

export function tracePath(id: TraceId) {
	return ScopeRoute.print(
		ScopeRoute.Home({
			search: {
				all: Option.none(),
				metric: Option.none(),
				operation: Option.none(),
				pane: Option.none(),
				range: Option.none(),
				side: Option.none(),
				source: Option.none(),
				span: Option.none(),
				trace: Option.some(id),
				view: Option.none()
			}
		})
	)
}

export class CopyTrace extends Command.Service<CopyTrace>()('Scope/CopyTrace', {
	args: {path: Schema.String},
	error: TelemetryError
}) {}

export type ListOperation = typeof ListOperation.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A saved overview drops its traces; the live Overview and the saved one both satisfy this wider shape.
export const ListOperation = Operation.mapFields(operation => ({...operation, traces: Schema.Array(OperationTrace)}))
export type ListOverview = typeof ListOverview.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A saved overview drops its traces; the live Overview and the saved one both satisfy this wider shape.
export const ListOverview = Overview.mapFields(() => ({
	apps: Schema.Array(Overview.fields.apps.value.mapFields(app => ({...app, operations: Schema.Array(ListOperation)})))
}))

// The app a plain open lands on: the one whose newest failed trace is newest, else the first tab.
export function openingApp(overview: ListOverview) {
	return pipe(
		Array.flatMap(overview.apps, app =>
			Array.flatMap(app.operations, operation =>
				Array.flatMap(operation.traces, trace => {
					if (Option.isNone(trace.failure)) return []
					return [{app: app.name, start: trace.start}]
				})
			)
		),
		Array.match({
			onEmpty: () => Option.none<{app: AppName; start: DateTime.Utc}>(),
			onNonEmpty: entries =>
				Option.some(
					Array.max(
						entries,
						Order.mapInput(DateTime.Order, entry => entry.start)
					)
				)
		}),
		Option.map(Struct.get('app')),
		Option.orElse(() => Option.map(Array.head(overview.apps), Struct.get('name')))
	)
}

export type SavedScope = typeof SavedScope.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The device view stores and restores this plain record itself.
export const SavedScope = Schema.Struct({overview: ListOverview, range: TimeFrame})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Scope/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const activityAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'activity.watch', range))
	const overviewAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'telemetry.watch', range))
	// Scope's metrics are watched per range, and one metric's detail per app and name.
	const metricAtoms = Atom.family((query: MetricQuery) => liveAtom(shell, Client, 'metrics.read', query))
	const metricsAtoms = Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'metrics.watch', range))
	const saved = yield* deviceView(shell, SavedScope, ScopeRoute, (read, route) => {
		if (!ScopeRoute.isAnyOf(['Home'])(route)) return Option.none()
		const range = rangeOf(route.search)
		return Option.map(read(overviewAtoms(range)), current => ({
			overview: {apps: Array.map(current.apps, Struct.evolve({operations: Array.map(Struct.assign({traces: []}))}))},
			range
		}))
	})
	return {
		account: shell.account,
		activity: activityAtoms,
		diagnostic: Atom.family((query: DiagnosticQuery) => liveAtom(shell, Client, 'telemetry.diagnostic', query)),
		metric: metricAtoms,
		metrics: metricsAtoms,
		overview: Atom.family((range: TimeFrame) =>
			saved.read<ListOverview, ScopeReadFailure>(overviewAtoms(range), copy =>
				copy.range === range ? Option.some(copy.overview) : Option.none()
			)
		),
		savedSignOut: () => registry.get(saved.signOut),
		sourceLogs: (query: SourceLogQuery) =>
			Client.runtime.atom(Effect.flatMap(Client, call => call('telemetry.searchLogs', query))),
		trace: Atom.family((id: TraceId) => liveAtom(shell, Client, 'telemetry.trace', {id}))
	}
})

export class ScopeReads extends Context.Service<ScopeReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/scope/reads/ScopeReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// Scope's own part of what a host mounts on: its reads.
export const layerScope = ScopeReads.layer
