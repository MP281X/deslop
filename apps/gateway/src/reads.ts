import {Array, Cause, Context, Effect, Function, Layer, Option, Redacted, Schema, Struct, pipe} from 'effect'

import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import type {AiKeyUsageRequest} from '#ai-metering/contract.ts'
import {AiUsageWindow} from '#ai-metering/contract.ts'
import {AiProvider, AiSetKey} from '#ai-proxy/contract.ts'
import {McpUsageWindow, ServerId, ServerUrl, WatchedConnection} from '#connections/contract.ts'
import {ConnectOutcome, ConnectReturn} from '#grants/contract.ts'

type GatewayReadFailure = typeof GatewayReadFailure.Type
export const GatewayReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export const GatewayRoute = Route.union({
	Home: Route.make('/', {
		search: {
			connection: Schema.OptionFromOptional(ServerId),
			key: Schema.OptionFromOptional(AiProvider),
			// Every key and server, which the home's icon opens.
			list: Schema.OptionFromOptional(Schema.Literal('all')),
			outcome: Schema.OptionFromOptional(ConnectOutcome),
			period: Schema.OptionFromOptional(TimeFrame),
			server: Schema.OptionFromOptional(ServerId)
		}
	}),
	NotFound: Route.make('/*')
})

export type GatewayRoute = typeof GatewayRoute.Type

export function periodOf(route: GatewayRoute): TimeFrame {
	if (!GatewayRoute.isAnyOf(['Home'])(route)) return '24h'
	return Option.getOrElse(route.search.period, Function.constant('24h' as const))
}

// The home is one level, the list of every key and server and a key's or server's page another.
function routeDepth(route: GatewayRoute) {
	if (!GatewayRoute.isAnyOf(['Home'])(route)) return Option.none<number>()
	if (Option.isNone(route.search.key) && Option.isNone(route.search.list) && Option.isNone(route.search.server)) {
		return Option.some(0)
	}
	return Option.some(1)
}

// What returning from the list lands on: the home over the period on screen.
export function homeRoute(route: GatewayRoute) {
	if (!GatewayRoute.isAnyOf(['Home'])(route)) return GatewayRoute.Home({search: {}})
	return GatewayRoute.Home({search: {period: route.search.period}})
}

// Returning from the list to the home goes back in history when the home is the page before it.
export const navigation = workspaceNavigation(
	GatewayRoute,
	routeDepth,
	(previous, target) => Option.contains(routeDepth(previous), 0) && periodOf(previous) === periodOf(target)
)

export function selectedProvider(route: GatewayRoute) {
	if (GatewayRoute.isAnyOf(['Home'])(route) && Option.isNone(route.search.server)) return route.search.key
	return Option.none<AiProvider>()
}

// Returning to a cached web page finishes the action without claiming provider approval.
export function completeConnect(result: Option.Option<ConnectReturn>) {
	return {
		route: pipe(
			result,
			Option.filter(found => found.outcome !== 'superseded'),
			Option.map(found =>
				GatewayRoute.Home({
					search: {
						connection: Option.some(found.connection),
						outcome: Option.some(found.outcome),
						period: Option.some(found.period)
					}
				})
			)
		),
		state: {busy: false, connectFeedback: Option.none()}
	}
}

export type Entry = typeof Entry.Type
// What someone pastes or types: a key or a server's address, which the model holds redacted.
export const Entry = Schema.Redacted(Schema.String)

type SavedGateway = typeof SavedGateway.Type
const SavedGateway = Schema.Struct({
	ai: Schema.OptionFromOptionalKey(AiUsageWindow),
	mcp: Schema.OptionFromOptionalKey(McpUsageWindow),
	period: TimeFrame,
	servers: Schema.Array(WatchedConnection)
})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Gateway/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const aiUsageAtoms = Atom.family((period: TimeFrame) => liveAtom(Client, 'ai-metering.usage', period))
	const mcpUsageAtoms = Atom.family((period: TimeFrame) => liveAtom(Client, 'connections.usage', period))
	const servers = liveAtom(Client, 'connections.watch')
	const saved = yield* deviceView(
		shell,
		SavedGateway,
		GatewayRoute,
		(read, route) => {
			if (!GatewayRoute.isAnyOf(['Home'])(route)) return Option.none()
			const period = periodOf(route)
			const items = read(servers)
			const ai = read(aiUsageAtoms(period))
			const mcp = read(mcpUsageAtoms(period))
			return Option.map(items, found => ({ai, mcp, period, servers: Array.map(found, Struct.assign({icons: []}))}))
		},
		{admin: true}
	)
	return {
		account: shell.account,
		aiUsage: Atom.family((period: TimeFrame) =>
			saved.read(aiUsageAtoms(period), copy => (copy.period === period ? copy.ai : Option.none()))
		),
		client: Client,
		keyUsage: Atom.family((request: AiKeyUsageRequest) => liveAtom(Client, 'ai-metering.keyUsage', request)),
		keys: liveAtom(Client, 'ai-proxy.key'),
		mcpUsage: Atom.family((period: TimeFrame) =>
			saved.read(mcpUsageAtoms(period), copy => (copy.period === period ? copy.mcp : Option.none()))
		),
		runtime: Client.runtime,
		savedSignOut: saved.signOut,
		servers: saved.read(servers, copy => Option.some(copy.servers))
	}
})

export class GatewayReads extends Context.Service<GatewayReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/gateway/reads/GatewayReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({
	AddServer: {period: TimeFrame, url: Entry},
	Connect: {id: ServerId, period: TimeFrame},
	SaveKey: {input: AiSetKey}
})

// Opens the gateway's Connect page: the web navigates, the iPhone app starts an authentication session.
export class Open extends Command.Service<Open>()('Gateway/Open', {
	args: {id: ServerId, path: Schema.String, period: TimeFrame},
	error: AuthError,
	success: Schema.OptionFromUndefinedOr(ConnectReturn)
}) {}

export class Execute extends Command.Service<Execute>()('Gateway/Execute', {
	args: {action: Action},
	error: Schema.Union([AuthError, WriteError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Schema.OptionFromUndefinedOr(ConnectReturn)
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* GatewayReads
			const registry = yield* AtomRegistry.AtomRegistry
			const open = yield* Open
			// A finished action answers with the server whose authorization page opens next, if any.
			const actionAtom = reads.runtime.fn(
				Effect.fnUntraced(function* (request: Action) {
					if (Action.isAnyOf(['Connect'])(request)) return Option.some({id: request.id, period: request.period})
					if (Action.isAnyOf(['SaveKey'])(request)) {
						yield* writeOutcome((yield* reads.client)('ai-proxy.setKey', request.input))
						return Option.none<{id: ServerId; period: TimeFrame}>()
					}
					const url = yield* Effect.mapError(Schema.decodeEffect(ServerUrl)(Redacted.value(request.url)), cause =>
						AuthError.make({
							cause: Option.some(cause),
							message: 'Enter a public HTTPS MCP URL without credentials or a fragment, outside the gateway itself.',
							reason: AuthReason.cases.Failed.make({})
						})
					)
					const server = yield* writeOutcome((yield* reads.client)('connections.add', {url}))
					return Option.liftPredicate({id: server.id, period: request.period}, () => server.status !== 'Connected')
				})
			)
			return request =>
				Effect.sync(() => registry.set(actionAtom, request.action)).pipe(
					Effect.flatMap(() => AtomRegistry.getResult(registry, actionAtom, {suspendOnWaiting: true})),
					Effect.flatMap(
						Option.match({
							onNone: () => Effect.succeedNone,
							onSome: target => open({...target, path: `/oauth/connect?${new URLSearchParams(target)}`})
						})
					),
					Effect.tap(result => {
						if (!Option.exists(result, found => found.outcome === 'connected')) return Effect.void
						return Effect.sync(() => registry.refresh(reads.servers)).pipe(
							Effect.andThen(AtomRegistry.getResult(registry, reads.servers, {suspendOnWaiting: true})),
							Effect.ignore({log: 'Warn', message: 'Could not refresh MCP servers after Connect'})
						)
					}),
					Effect.ensuring(Effect.sync(() => registry.set(actionAtom, Atom.Reset)))
				)
		})
	)
}

// Gateway's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerGateway = Layer.provideMerge(Execute.layer, GatewayReads.layer)
