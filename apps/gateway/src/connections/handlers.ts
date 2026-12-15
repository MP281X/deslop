import {Array, Effect, Option, Predicate, Schema, Stream, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'
import {AuthError, AuthReason, CurrentAdmin, CurrentUser} from '@deslop/runtime/shared/auth'

import {ConnectionItem, ConnectionsRpcs, ConnectionStatus, FailureReason, ServerId} from './contract.ts'
import {CONNECTIONS, connectionsOf, connectionsView} from './mcp-app.ts'
import {callsByServer} from './screen.ts'
import {Connections, gatewayUrl} from './server.ts'
import {removedServer} from './storage.ts'

import {Gateway} from '#gateway/server.ts'

class ListParams extends Schema.Class<ListParams, {readonly brand: unique symbol}>('gateway/ListParams')({
	server: Schema.OptionFromOptionalKey(
		ServerId.annotate({description: 'A server id, the prefix before __ in its tool names.'})
	)
}) {}

export const connectionsTools = Toolkit.make(
	Tool.make('list_mcp_connections', {
		description:
			"Use when an MCP tool is missing or failing, or to see each server's state; returns each server's id, status, tool count and error, and one server's own instructions when named.",
		failure: AuthError,
		parameters: ListParams,
		success: Schema.Struct({
			servers: Schema.Array(
				Schema.Struct({
					error: Schema.OptionFromOptionalKey(FailureReason),
					id: ServerId,
					instructions: Schema.OptionFromOptionalKey(Schema.String),
					status: ConnectionStatus,
					tools: Schema.Int
				})
			)
		})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(CONNECTIONS)),
	// The connections page's rows, drawn as the web app draws them, with one server's instructions open.
	Tool.make('mcp_connection_rows', {
		dependencies: [CurrentUser],
		description: 'The connections page’s rows, for the connections page.',
		failure: AuthError,
		parameters: Schema.Struct({...ListParams.fields, open: Schema.OptionFromOptionalKey(ServerId)}),
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(CONNECTIONS)),
	Tool.make('remove_mcp_server', {
		dependencies: [CurrentUser],
		description:
			'Use when the user asks to remove a shared MCP server; removes it by the id list_mcp_connections returns.',
		failure: AuthError,
		parameters: Schema.Struct({
			server: ServerId.annotate({description: 'A server id, the prefix before __ in its tool names.'})
		}),
		success: Schema.Struct({server: ServerId})
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
)

export const connectionsToolHandlers = connectionsTools.toLayer(
	Effect.gen(function* () {
		const connections = yield* Connections
		const gateway = yield* Gateway
		const base = yield* gatewayUrl
		// Every server, or the one named, which must exist.
		const listed = Effect.fnUntraced(function* (server: Option.Option<ServerId>) {
			const all = yield* connections.definitions
			const id = Option.getOrUndefined(server)
			if (Predicate.isNotUndefined(id) && !Array.some(all, found => found.id === id)) {
				return yield* AuthError.make({
					message: `Unknown server ${id}; valid servers: ${pipe(
						all,
						Array.map(Struct.get('id')),
						Array.join(', ')
					)}. Nothing changed.`,
					reason: AuthReason.cases.Failed.make({})
				})
			}
			return Array.filter(all, found => Predicate.isUndefined(id) || found.id === id)
		})
		return connectionsTools.of({
			list_mcp_connections: Effect.fnUntraced(function* (input) {
				const id = Option.getOrUndefined(input.server)
				return {
					servers: Array.map(yield* listed(input.server), server => ({
						error: server.error,
						instructions: id === server.id ? server.instructions : Option.none<string>(),
						...Struct.pick(server, ['id', 'status', 'tools'])
					}))
				}
			}),
			mcp_connection_rows: Effect.fnUntraced(function* (input) {
				const servers = yield* listed(input.server)
				// Each server's calls over the last day, which only an admin may read.
				const admin = yield* Effect.option(requireAdmin(yield* CurrentUser, 'Only an admin can manage MCP servers'))
				const calls = yield* Option.match(admin, {
					onNone: () => Effect.succeedNone,
					onSome: user =>
						Stream.runHead(connections.usage('24h', user)).pipe(
							Effect.option,
							Effect.map(Option.flatten),
							Effect.map(Option.map(callsByServer))
						)
				})
				const origin = Option.as(admin, base)
				const view = connectionsOf(servers, calls, {open: input.open, origin, server: input.server})
				return yield* renderMcp(h => connectionsView(h, view))
			}),
			remove_mcp_server: Effect.fnUntraced(function* (input) {
				yield* connections.remove(
					input.server,
					yield* requireAdmin(yield* CurrentUser, 'Only an admin can manage MCP servers')
				)
				yield* gateway.removed
				return {server: input.server}
			})
		})
	})
)

export const connectionsHandlers = ConnectionsRpcs.toLayer(
	Effect.gen(function* () {
		const connections = yield* Connections
		const gateway = yield* Gateway
		return ConnectionsRpcs.of({
			'connections.add': Effect.fnUntraced(function* (input, options) {
				const added = yield* connections.add(input.url, yield* CurrentAdmin, options.headers)
				// A new server's tools are read now, so its first list is not empty.
				if (added.status === 'Connected') {
					yield* Effect.ignore(gateway.connected(added, options.headers, Option.none()), {
						log: 'Warn',
						message: 'Cannot publish MCP tools for the new connection'
					})
				}
				const latest = yield* Effect.catchReason(connections.get(added.id), 'AuthError', 'Unavailable', cause =>
					AuthError.make({
						cause: Option.some(cause),
						message: 'Server added. Refresh Gateway to see its tools.',
						reason: AuthReason.cases.Unavailable.make({})
					})
				)
				if (latest.generation !== added.generation) return yield* removedServer
				return ConnectionItem.of(latest)
			}),
			'connections.usage': period => Stream.unwrap(Effect.map(CurrentAdmin, admin => connections.usage(period, admin))),
			'connections.watch': () => Stream.unwrap(Effect.map(CurrentAdmin, connections.watch))
		})
	})
)
