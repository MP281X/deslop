import {Command, Route} from '@effect/ui'

import {Cause, Context, Effect, Function, Layer, Option, Schema, SchemaGetter, pipe} from 'effect'

import {Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {
	AppName,
	DiagnosticQuery,
	Runtime,
	SpanId,
	SpanLocator,
	TelemetryError,
	TelemetryRpcs,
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
	operation: Schema.OptionFromOptionalKey(Schema.String),
	pane: Schema.OptionFromOptionalKey(Schema.Literals(['Traces', 'Trace', 'Span'])),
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

// How deep the URL goes: the list, then an operation's traces, a trace and a span, of which the iPhone shows each on a page of its own.
export function levelOf(search: Search, iphone = false) {
	if (Option.isSome(search.span)) {
		if (iphone) return 3
		return 2
	}
	if (iphone && (Option.contains(search.pane, 'Trace') || Option.isSome(search.trace))) return 2
	if (Option.isSome(search.pane) || Option.isSome(search.operation) || Option.isSome(search.trace)) return 1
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

function makeReads(shell: Context.Service.Shape<typeof Shell>) {
	class Client extends AtomRpc.Service<Client>()('Scope/Rpc', {
		group: TelemetryRpcs.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	return {
		diagnostic: Atom.family((key: string) =>
			liveAtom(Client, 'telemetry.diagnostic', Schema.decodeSync(Schema.fromJsonString(DiagnosticQuery))(key))
		),
		overview: Atom.family((range: TimeFrame) => liveAtom(Client, 'telemetry.watch', range)),
		trace: Atom.family((id: TraceId) => liveAtom(Client, 'telemetry.trace', {id}))
	}
}

export class ScopeReads extends Context.Service<ScopeReads, ReturnType<typeof makeReads>>()(
	'@deslop/scope/reads/ScopeReads'
) {
	static readonly layer = Layer.effect(this, Effect.map(Shell, makeReads))
}

// Scope's own part of what a host mounts on: its reads.
export const layerScope = ScopeReads.layer
