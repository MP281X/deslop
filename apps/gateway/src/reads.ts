import {Array, Cause, Context, Effect, Layer, Option, Redacted, Schema, pipe} from 'effect'

import {Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell, workspaceNavigation} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import type {AiKeyUsageRequest} from '#ai-metering/contract.ts'
import {AiUsageWindow, SetBudget} from '#ai-metering/contract.ts'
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
			connection: Schema.optional(ServerId),
			key: Schema.optional(AiProvider),
			// Every key and server, which the home's icon opens.
			list: Schema.optional(Schema.Literal('all')),
			outcome: Schema.optional(ConnectOutcome),
			period: Schema.optional(TimeFrame),
			server: Schema.optional(ServerId)
		}
	}),
	NotFound: Route.make('/*')
})

export type GatewayRoute = typeof GatewayRoute.Type

export function periodOf(route: GatewayRoute): TimeFrame {
	if (GatewayRoute.isAnyOf(['Home'])(route)) return route.search.period ?? '24h'
	return '24h'
}

// The home is one level, the list of every key and server and a key's or server's page another.
function routeDepth(route: GatewayRoute) {
	if (!GatewayRoute.isAnyOf(['Home'])(route)) return undefined
	if (route.search.key === undefined && route.search.list === undefined && route.search.server === undefined) return 0
	return 1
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
	(previous, target) => routeDepth(previous) === 0 && periodOf(previous) === periodOf(target)
)

export function selectedProvider(route: GatewayRoute) {
	if (GatewayRoute.isAnyOf(['Home'])(route) && route.search.server === undefined) return route.search.key
	return undefined
}

// Returning to a cached web page finishes the action without claiming provider approval.
export function completeConnect(result?: ConnectReturn) {
	const state = {busy: false, connectFeedback: undefined}
	if (result === undefined || result.outcome === 'superseded') return {route: undefined, state}
	return {route: GatewayRoute.Home({search: result}), state}
}

export type Entry = typeof Entry.Type
// What someone pastes or types: a key or a server's address, which the model holds redacted.
export const Entry = Schema.Redacted(Schema.String)

type SavedGateway = typeof SavedGateway.Type
const SavedGateway = Schema.Struct({
	ai: Schema.optionalKey(AiUsageWindow),
	mcp: Schema.optionalKey(McpUsageWindow),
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
			if (!GatewayRoute.isAnyOf(['Home'])(route)) return undefined
			const period = periodOf(route)
			const items = read(servers)
			const ai = read(aiUsageAtoms(period))
			const mcp = read(mcpUsageAtoms(period))
			if (items === undefined) return undefined
			return {
				...(ai !== undefined && {ai}),
				...(mcp !== undefined && {mcp}),
				period,
				servers: Array.map(items, server => ({...server, icons: []}))
			}
		},
		{
			admin: true,
			route: route => {
				if (!GatewayRoute.isAnyOf(['Home'])(route)) return GatewayRoute.Home({search: {}})
				return GatewayRoute.Home({
					search: {
						key: route.search.key,
						list: route.search.list,
						period: route.search.period,
						server: route.search.server
					}
				})
			}
		}
	)
	return {
		account: shell.account,
		aiUsage: Atom.family((period: TimeFrame) =>
			saved.read(aiUsageAtoms(period), copy => {
				if (copy.period !== period) return undefined
				return copy.ai
			})
		),
		client: Client,
		keyUsage: Atom.family((request: AiKeyUsageRequest) => liveAtom(Client, 'ai-metering.keyUsage', request)),
		keys: liveAtom(Client, 'ai-proxy.key'),
		mcpUsage: Atom.family((period: TimeFrame) =>
			saved.read(mcpUsageAtoms(period), copy => {
				if (copy.period !== period) return undefined
				return copy.mcp
			})
		),
		runtime: Client.runtime,
		savedSignOut: saved.signOut,
		servers: saved.read(servers, copy => copy.servers)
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
	SaveBudget: {input: SetBudget},
	SaveKey: {input: AiSetKey}
})

// Opens the gateway's Connect page: the web navigates, the iPhone app starts an authentication session.
export class Open extends Command.Service<Open>()('Gateway/Open', {
	args: {id: ServerId, path: Schema.String, period: TimeFrame},
	error: AuthError,
	success: Schema.UndefinedOr(ConnectReturn)
}) {}

// Puts the gateway's MCP URL on the clipboard.
export class Copy extends Command.Service<Copy>()('Gateway/Copy', {args: {}, error: AuthError}) {}

export class Execute extends Command.Service<Execute>()('Gateway/Execute', {
	args: {action: Action},
	error: Schema.Union([AuthError, WriteError, Schema.declare(Cause.isNoSuchElementError)]),
	success: Schema.UndefinedOr(ConnectReturn)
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
					if (Action.isAnyOf(['SaveBudget'])(request)) {
						yield* writeOutcome((yield* reads.client)('ai-metering.setBudget', request.input))
						return Option.none<{id: ServerId; period: TimeFrame}>()
					}
					if (Action.isAnyOf(['SaveKey'])(request)) {
						yield* writeOutcome((yield* reads.client)('ai-proxy.setKey', request.input))
						return Option.none<{id: ServerId; period: TimeFrame}>()
					}
					const url = yield* Effect.mapError(Schema.decodeEffect(ServerUrl)(Redacted.value(request.url)), cause =>
						AuthError.make({
							cause,
							message: 'Enter a public HTTPS MCP URL without credentials or a fragment, outside the gateway itself.'
						})
					)
					const server = yield* writeOutcome((yield* reads.client)('connections.add', {url}))
					return Option.liftPredicate({id: server.id, period: request.period}, () => server.status !== 'Connected')
				})
			)
			return request =>
				pipe(
					Effect.sync(() => registry.set(actionAtom, request.action)),
					Effect.flatMap(() => AtomRegistry.getResult(registry, actionAtom, {suspendOnWaiting: true})),
					Effect.flatMap(
						Option.match({
							onNone: () => Effect.undefined,
							onSome: target => open({...target, path: `/oauth/connect?${new URLSearchParams(target)}`})
						})
					),
					Effect.tap(result => {
						if (result?.outcome !== 'connected') return Effect.void
						return pipe(
							Effect.sync(() => registry.refresh(reads.servers)),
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
