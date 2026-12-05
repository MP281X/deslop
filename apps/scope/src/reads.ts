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
	pipe
} from 'effect'

import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import type {SourceLogQuery} from '#telemetry/contract.ts'
import {
	AppName,
	DiagnosticQuery,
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

type RouteSpan = typeof RouteSpan.Type
const RouteSpan = pipe(
	Schema.TemplateLiteralParser([TraceId, ':', SpanId]),
	Schema.decodeTo(Schema.toType(SpanLocator), {
		decode: SchemaGetter.transform(parts => ({spanId: parts[2], traceId: parts[0]})),
		encode: SchemaGetter.transform(span => [span.traceId, ':', span.spanId] as const)
	})
)

const fields = {
	all: Schema.optionalKey(Schema.Literal('1')),
	operation: Schema.OptionFromOptionalKey(Schema.String),
	pane: Schema.OptionFromOptionalKey(Schema.Literals(['Operations', 'Traces', 'Trace', 'Span'])),
	range: Schema.OptionFromOptionalKey(TimeFrame),
	side: Schema.OptionFromOptionalKey(Runtime),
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

export function rangeOf(search: Search) {
	return Option.getOrElse(search.range, Function.constant('24h' as const))
}

// Whether the URL asks for the list of operations, which the home's icon opens: the list pane, or only an app to list, as Deploy's Traces link names.
export function listedOf(search: Search) {
	if (Option.isSome(search.operation) || Option.isSome(search.trace)) return false
	return Option.contains(search.pane, 'Operations') || (Option.isNone(search.pane) && Option.isSome(search.source))
}

// How deep the URL goes: the list, then an operation's traces, a trace and a span, of which the iPhone shows each on a page of its own.
export function levelOf(search: Search, iphone = false) {
	if (Option.isSome(search.span)) {
		if (iphone) return 3
		return 2
	}
	if (iphone && (Option.contains(search.pane, 'Trace') || Option.isSome(search.trace))) return 2
	if (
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
				operation: Option.none(),
				pane: Option.none(),
				range: Option.none(),
				side: Option.none(),
				source: Option.none(),
				span: Option.none(),
				trace: Option.some(id)
			}
		})
	)
}

export class CopyTrace extends Command.Service<CopyTrace>()('Scope/CopyTrace', {
	args: {path: Schema.String},
	error: TelemetryError
}) {}

export function encodeDiagnostic(query: DiagnosticQuery) {
	return Schema.encodeSync(Schema.fromJsonString(DiagnosticQuery))(query)
}

const ListOperation = Operation.mapFields(operation => ({...operation, traces: Schema.Array(OperationTrace)}))
export type ListOverview = typeof ListOverview.Type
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
		Option.map(entry => entry.app),
		Option.orElse(() => Option.map(Array.head(overview.apps), app => app.name))
	)
}

type SavedScope = typeof SavedScope.Type
const SavedScope = Schema.Struct({overview: ListOverview, range: TimeFrame})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	const registry = yield* AtomRegistry.AtomRegistry
	class Client extends AtomRpc.Service<Client>()('Scope/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const activityAtoms = Atom.family((range: TimeFrame) => liveAtom(Client, 'activity.watch', range))
	const overviewAtoms = Atom.family((range: TimeFrame) => liveAtom(Client, 'telemetry.watch', range))
	const saved = yield* deviceView(
		shell,
		SavedScope,
		ScopeRoute,
		(read, route) => {
			if (!ScopeRoute.isAnyOf(['Home'])(route)) return undefined
			const range = rangeOf(route.search)
			const current = read(overviewAtoms(range))
			if (current === undefined) return undefined
			return {
				overview: {
					apps: Array.map(current.apps, app => ({
						...app,
						operations: Array.map(app.operations, Struct.assign({traces: []}))
					}))
				},
				range
			}
		},
		{
			route: route =>
				ScopeRoute.Home({search: {...route.search, pane: Option.none(), span: Option.none(), trace: Option.none()}})
		}
	)
	return {
		account: shell.account,
		activity: activityAtoms,
		diagnostic: Atom.family((key: string) =>
			liveAtom(Client, 'telemetry.diagnostic', Schema.decodeSync(Schema.fromJsonString(DiagnosticQuery))(key))
		),
		overview: Atom.family((range: TimeFrame) =>
			saved.read<ListOverview, ScopeReadFailure>(overviewAtoms(range), copy => {
				if (copy.range !== range) return undefined
				return copy.overview
			})
		),
		savedSignOut: () => registry.get(saved.signOut),
		sourceLogs: (query: SourceLogQuery) =>
			Client.runtime.atom(Effect.flatMap(Client, call => call('telemetry.searchLogs', query))),
		trace: Atom.family((id: TraceId) => liveAtom(Client, 'telemetry.trace', {id}))
	}
})

export class ScopeReads extends Context.Service<ScopeReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/scope/reads/ScopeReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

// Scope's own part of what a host mounts on: its reads.
export const layerScope = ScopeReads.layer
