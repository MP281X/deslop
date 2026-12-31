import {Array, Effect, HashSet, Layer, Option, Predicate, Ref, Struct, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Hex} from 'effect/encoding'
import {Headers, HttpServerRequest, HttpTraceContext} from 'effect/http'
import {RpcServer} from 'effect/rpc'
import type {Rpc, RpcGroup, RpcMessage} from 'effect/rpc'

import {AppRouter} from '#server/router.ts'
import {CONNECTION_HEADER, FRAME_HEADERS, RpcAdmin, RpcGuest, RpcUser, upgradeOnlyHeaders} from '#shared/auth.ts'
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
		const random = yield* SecureRandom.SecureRandom
		const websocket = yield* RpcServer.makeProtocolWithHttpEffectWebsocket
		yield* (yield* AppRouter).router.add(
			'GET',
			RPC_PATH,
			Effect.gen(function* () {
				const connection = Hex.encode(yield* random.randomBytes(16))
				return yield* Effect.updateService(websocket.httpEffect, HttpServerRequest.HttpServerRequest, request =>
					request.modify({
						headers: pipe(
							request.headers,
							Headers.remove(FRAME_HEADERS),
							Headers.set(CONNECTION_HEADER, connection),
							Headers.set(FRAME_HEADERS, '')
						)
					})
				)
			})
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

export type AccessWord = typeof RpcAdmin | typeof RpcGuest | typeof RpcUser
const ACCESS_WORDS = [RpcAdmin, RpcGuest, RpcUser]

// The RPCs of a group that carry none of RpcGuest, RpcUser and RpcAdmin.
export type Undeclared<R> =
	R extends Rpc.Rpc<infer Tag, infer _Payload, infer _Success, infer _Error, infer Middleware, infer _Requires>
		? [Extract<Middleware, AccessWord>] extends [never]
			? Tag
			: never
		: never

// Only what the wire can carry matters, wherever the error was declared.
export type DiagnosticEncoded<E> = E extends {readonly cause?: infer C} ? Exclude<C, undefined> : never
export type Leaks<R extends Rpc.Any> = R extends Rpc.Any
	? [DiagnosticEncoded<Rpc.ErrorExitSchema<R>['Encoded']>] extends [never]
		? never
		: R['_tag']
	: never

function carries(rpc: Rpc.Any, words: readonly AccessWord[]) {
	if (!Predicate.hasProperty(rpc, 'middlewares') || !Predicate.isIterable(rpc.middlewares)) return false
	const carried = HashSet.fromIterable(rpc.middlewares)
	return Array.some(words, word => HashSet.has(carried, word))
}

function serve<Rpcs extends Rpc.Any>(group: RpcGroup.RpcGroup<Rpcs>, options: {readonly disableTracing?: boolean}) {
	return RpcServer.layer(
		// Marked for every server before its handler or auth check runs, so a subscription is never read as a failed call.
		group.middleware(RpcStream),
		// One call that crashes ends itself, never the other reads of its connection.
		{disableFatalDefects: true, disableTracing: options.disableTracing}
	).pipe(Layer.provide(layerRpcProtocol), Layer.provide(layerRpcStream))
}

export function layerRpc<Rpcs extends Rpc.Any, E, R>(options: {
	disableTracing?: boolean
	group: RpcGroup.RpcGroup<Rpcs> &
		([Undeclared<Rpcs>] extends [never]
			? unknown
			: {readonly 'declare RpcGuest, RpcUser or RpcAdmin on': Undeclared<Rpcs>}) &
		([Leaks<Rpcs>] extends [never]
			? unknown
			: {readonly 'use LocalCause to keep diagnostics off the wire in': Leaks<Rpcs>}) &
		([Unsafe<Rpcs>] extends [never]
			? unknown
			: {readonly 'read the caller from CurrentUser and brand each id instead of a payload field in': Unsafe<Rpcs>})
	handlers: Layer.Layer<Rpc.ToHandler<Rpcs>, E, R>
}) {
	const calls = Array.map(Array.fromIterable<readonly [string, Rpc.Any]>(options.group.requests), entry => entry[1])
	const guests = Array.some(calls, rpc => carries(rpc, [RpcGuest]))
	const opens = Layer.effectDiscard(
		Effect.flatMap(AppRouter, router => (guests ? Ref.set(router.guests, true) : Effect.void))
	)
	// A group with a call that got past the types without an access word is the admin's alone.
	return Array.every(calls, rpc => carries(rpc, ACCESS_WORDS))
		? serve(options.group, options).pipe(Layer.provide(options.handlers), Layer.merge(opens))
		: serve(options.group.middleware(RpcAdmin), options).pipe(Layer.provide(options.handlers), Layer.merge(opens))
}
