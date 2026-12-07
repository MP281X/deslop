import {NodeSocket} from '@effect/platform-node'

import {Effect, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'
import type {HttpMethod} from 'effect/http'
import {Rpc, RpcClient, RpcGroup, RpcSchema, RpcSerialization} from 'effect/rpc'

import type {Identity} from './probe-access.ts'
import {rpcFailureCodec, rpcOutcome} from './probe-answer.ts'
import type {ProbeRpc} from './probe-capture.ts'
import {sample, traceExport} from './probe-fixtures.ts'

import {MCP_PATH} from '#shared/schema.ts'

// The streaming and plain shapes of one contract's call, over a socket to the running app.
export const rpcRequest = Effect.fn('Probe.rpcRequest')(
	function* (app: string, origin: string, rpc: ProbeRpc, identity: Identity) {
		const input = yield* sample(rpc.contract.payloadSchema, `${app} ${rpc.name}`)
		const options = {headers: {'x-probe-caller': identity}}
		const encoded = {
			error: rpcFailureCodec(Rpc.exitSchema(rpc.contract).error),
			payload: Schema.toEncoded(rpc.contract.payloadSchema)
		}

		return yield* Effect.provideContext(
			Effect.gen(function* () {
				if (RpcSchema.isStreamSchema(rpc.contract.successSchema)) {
					return yield* Effect.flatMap(
						Stream.runHead(
							(yield* RpcClient.make(
								RpcGroup.make(
									Rpc.make(rpc.name, {
										...encoded,
										stream: true,
										success: Schema.toEncoded(rpc.contract.successSchema.success)
									})
								),
								{flatten: true}
							))(rpc.name, input, options)
						),
						Effect.fromOption
					)
				}

				return yield* (yield* RpcClient.make(
					RpcGroup.make(Rpc.make(rpc.name, {...encoded, success: Schema.toEncoded(rpc.contract.successSchema)})),
					{flatten: true}
				))(rpc.name, input, options)
			}),
			yield* Layer.build(
				RpcClient.layerProtocolSocket().pipe(
					Layer.provide(NodeSocket.layerWebSocket(`${String.replace(origin, 'http:', 'ws:')}/api/rpc`)),
					Layer.provide(RpcSerialization.layerSchemaBinary())
				)
			)
		)
	},
	Effect.scoped,
	rpcOutcome
)

// A request comes from the app's own page, so a refusal is authorization's, not the cross-site guard's; MCP refuses pages and answers agents, which send no Origin.
export const httpRequest = Effect.fn('Probe.httpRequest')(function* (
	app: string,
	target: {readonly canonical: string; readonly origin: string},
	caller: string,
	method: HttpMethod.HttpMethod,
	route: {readonly method: string; readonly path: string}
) {
	const path = pipe(
		route.path,
		String.replaceAll(':index', '0'),
		String.replaceAll(/:[a-zA-Z]+/gu, 'probe'),
		String.replaceAll('*', 'probe')
	)
	return yield* pipe(
		HttpClientRequest.make(method)(`${target.origin}${path}`, {
			headers: {
				'x-probe-caller': caller,
				...(route.path === MCP_PATH ? {} : {origin: target.canonical, 'sec-fetch-site': 'same-origin'})
			},
			urlParams: {code: 'probe', id: 'probe', state: 'probe'}
		}),
		fixture =>
			app === 'scope' && method === 'POST' && route.path === '/v1/traces'
				? Effect.flatMap(traceExport, body => HttpClientRequest.bodyJson(fixture, body))
				: HttpClientRequest.bodyJson(fixture, {}),
		Effect.flatMap(HttpClient.execute),
		Effect.flatMap(response =>
			Effect.map(response.text, text => ({
				location: Option.fromUndefinedOr(response.headers['location']),
				status: response.status,
				text
			}))
		)
	)
})
