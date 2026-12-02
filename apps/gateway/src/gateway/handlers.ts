import {Array, Effect, HashMap, Result, Schema, Tuple, pipe} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {failureOptions} from '@deslop/runtime/shared/auth'
import {MCP_PATH} from '@deslop/runtime/shared/schema'

import {callingConnection, listingConnections} from './catalogue.ts'
import {ToolRequest} from './contract.ts'
import {Gateway} from './server.ts'

import {Connections} from '#connections/server.ts'

// Discovery runs before MCP's registry lookup, after bearer verification; calls await only their server.
export const gatewayHttp = HttpRouter.middleware()(
	Effect.gen(function* () {
		const gateway = yield* Gateway
		const auth = yield* Auth
		const connections = yield* Connections
		const call = Effect.fnUntraced(function* <E, R>(
			app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
			request: HttpServerRequest.HttpServerRequest,
			tool: {readonly id: unknown; readonly params: {readonly name: string}}
		) {
			const resolved = yield* Effect.result(
				gateway.resolve(tool.params.name, request.headers, Effect.isSuccess(auth.user(request.headers)))
			)
			if (Result.isSuccess(resolved)) return yield* Effect.provideService(app, callingConnection, resolved.success)
			// A tool the Gateway cannot route is shown to the agent as a failed tool result.
			return HttpServerResponse.jsonUnsafe({
				id: tool.id,
				jsonrpc: '2.0',
				result: {content: [{text: resolved.failure.message, type: 'text'}], isError: true}
			})
		})
		return app =>
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				if (request.method !== 'POST' || request.url !== MCP_PATH || request.headers['origin'] !== undefined) {
					return yield* app
				}
				const body = yield* Effect.result(request.json)
				if (Result.isFailure(body) || !Schema.is(ToolRequest)(body.success)) return yield* app
				if (body.success.method === 'tools/call') return yield* call(app, request, body.success)
				const verified = yield* Effect.result(auth.user(request.headers))
				if (Result.isFailure(verified)) {
					return HttpServerResponse.jsonUnsafe({error: verified.failure.message}, failureOptions(verified.failure, 401))
				}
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
)
