import {Effect, Layer, Option, Predicate, Struct, pipe} from 'effect'

import {Headers, HttpServerRequest, HttpTraceContext} from 'effect/http'
import {RpcServer} from 'effect/rpc'
import type {Rpc, RpcGroup, RpcMessage} from 'effect/rpc'

import {AppRouter} from '#server/router.ts'
import {FRAME_HEADERS, upgradeOnlyHeaders} from '#shared/auth.ts'
import type {RpcMember, RpcPublic} from '#shared/auth.ts'
import {RpcStream, layerRpcStream} from '#shared/rpc.ts'
import type {Unsafe} from '#shared/rpc.ts'
import {RPC_PATH} from '#shared/schema.ts'

// Whatever a caller says its trace is reaches every span under it, so only real ids count: any other could make an export too large for Scope to take.
export function namesTrace(message: Partial<RpcMessage.RequestEncoded>) {
	return Option.isSome(
		HttpTraceContext.w3c(Headers.fromInput({traceparent: `00-${message.traceId}-${message.spanId}-01`}))
	)
}

// The socket is open to anyone: each RPC's own access word decides who may call it.
const layerRpcProtocol = Layer.effect(
	RpcServer.Protocol,
	Effect.gen(function* () {
		const websocket = yield* RpcServer.makeProtocolWithHttpEffectWebsocket
		yield* (yield* AppRouter).router.add(
			'GET',
			RPC_PATH,
			Effect.updateService(websocket.httpEffect, HttpServerRequest.HttpServerRequest, request =>
				request.modify({headers: pipe(request.headers, Headers.remove(FRAME_HEADERS), Headers.set(FRAME_HEADERS, ''))})
			)
		)
		return RpcServer.Protocol.of({
			...websocket.protocol,
			run: Effect.fnUntraced(function* (receive) {
				return yield* websocket.protocol.run((clientId, message) => {
					if (!Predicate.isTagged(message, 'Request')) return receive(clientId, message)
					return receive(clientId, {
						...(namesTrace(message) ? message : Struct.omit(message, ['spanId', 'traceId'])),
						headers: upgradeOnlyHeaders(message.headers)
					})
				})
			})
		})
	})
)

// The RPCs of a group that carry neither RpcPublic nor RpcMember.
export type Undeclared<R> =
	R extends Rpc.Rpc<infer Tag, infer _Payload, infer _Success, infer _Error, infer Middleware, infer _Requires>
		? [Extract<Middleware, typeof RpcPublic | typeof RpcMember>] extends [never]
			? Tag
			: never
		: never

export function layerRpc<Rpcs extends Rpc.Any, E, R>(options: {
	disableTracing?: boolean
	group: RpcGroup.RpcGroup<Rpcs> &
		([Undeclared<Rpcs>] extends [never] ? unknown : {readonly 'declare RpcPublic or RpcMember on': Undeclared<Rpcs>}) &
		([Unsafe<Rpcs>] extends [never]
			? unknown
			: {readonly 'read the caller from CurrentUser and brand each id instead of a payload field in': Unsafe<Rpcs>})
	handlers: Layer.Layer<Rpc.ToHandler<Rpcs>, E, R>
}) {
	return Layer.provide(
		RpcServer.layer(
			// Marked for every server before its handler or auth check runs, so a subscription is never read as a failed call.
			options.group.middleware(RpcStream),
			// One call that crashes ends itself, never the other reads of its connection.
			{disableFatalDefects: true, disableTracing: options.disableTracing}
		),
		layerRpcProtocol
	).pipe(Layer.provide(options.handlers), Layer.provide(layerRpcStream))
}
