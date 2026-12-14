import {Array, Effect, HashMap, Predicate, Result, Schema, String, Tuple, pipe} from 'effect'

import type {McpProtocol} from 'effect/ai'
import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {HttpAuth} from '@deslop/runtime/server/auth'
import {MCP_PATH} from '@deslop/runtime/shared/schema'

import {callingConnection, listingConnections} from './catalogue.ts'
import {ToolRequest} from './contract.ts'
import {Gateway} from './server.ts'

import {Connections} from '#connections/server.ts'

// The sessionless protocol, whose every result says whether it is complete.
const STATELESS_PROTOCOL: Exclude<McpProtocol.ProtocolVersion, McpProtocol.StatefulProtocolVersion> = '2026-07-28'

// Discovery runs before MCP's registry lookup, inside the member gate, so only a named member starts it; calls await only their server.
export const gatewayHttp = HttpRouter.middleware()(
	Effect.gen(function* () {
		const gateway = yield* Gateway
		const connections = yield* Connections
		const call = Effect.fnUntraced(function* <E, R>(
			app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
			request: HttpServerRequest.HttpServerRequest,
			tool: {readonly id: unknown; readonly params: {readonly name: string}}
		) {
			const resolved = yield* Effect.result(gateway.resolve(tool.params.name, request.headers))
			if (Result.isSuccess(resolved)) return yield* Effect.provideService(app, callingConnection, resolved.success)
			// A tool the Gateway cannot route is shown to the agent as a failed tool result, in the shape of the request's protocol.
			const result = {
				content: [{text: `${resolved.failure.message}. The action did not run.`, type: 'text'}],
				isError: true
			}
			return HttpServerResponse.jsonUnsafe({
				id: tool.id,
				jsonrpc: '2.0',
				result:
					request.headers['mcp-protocol-version'] === STATELESS_PROTOCOL ? {...result, resultType: 'complete'} : result
			})
		})
		return app =>
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				if (
					request.method !== 'POST' ||
					Array.headNonEmpty(String.split(request.url, '?')) !== MCP_PATH ||
					Predicate.isNotUndefined(request.headers['origin'])
				) {
					return yield* app
				}
				const body = yield* Effect.result(request.json)
				if (Result.isFailure(body) || !Schema.is(ToolRequest)(body.success)) return yield* app
				if (body.success.method === 'tools/call') return yield* call(app, request, body.success)
				yield* gateway.first(request.headers)
				// A storage outage remains a failed listing rather than an apparently empty registry.
				const snapshot = yield* Effect.result(connections.definitions)
				if (Result.isFailure(snapshot)) {
					return HttpServerResponse.jsonUnsafe({error: snapshot.failure.message}, {status: 503})
				}
				const response = yield* Effect.provideService(
					app,
					listingConnections,
					pipe(
						snapshot.success,
						Array.map(connection => Tuple.make(connection.id, connection)),
						HashMap.fromIterable
					)
				)
				yield* gateway.refresh(request.headers)
				return response
			})
	})
).combine(HttpAuth)
