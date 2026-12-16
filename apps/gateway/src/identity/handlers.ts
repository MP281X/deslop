import {NodeSocket} from '@effect/platform-node'

import {Config, Effect, Function, Layer, Option, Redacted, Schema, Stream, Struct, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'
import {RpcClient, RpcSerialization} from 'effect/rpc'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {AuthError, AuthReason, ON_BEHALF_HEADER, SESSION_COOKIE} from '@deslop/runtime/shared/auth'
import {DirectoryRpcs, GATEWAY_ADDRESS, PeopleReadError} from '@deslop/runtime/shared/identity'
import {RPC_PATH} from '@deslop/runtime/shared/schema'

const unavailable = AuthError.make({
	message: 'Identity service unavailable',
	reason: AuthReason.cases.Unavailable.make({})
})

const client = RpcClient.make(DirectoryRpcs, {flatten: true})
type Directory = Effect.Success<typeof client>

// Auth verifies the original caller, including a browser still waiting for approval.
// Only the session cookie and the caller the runtime derived travel across the service boundary.
export const directoryHandlers = DirectoryRpcs.toLayer(
	Effect.gen(function* () {
		const domain = (yield* Origins).domain
		const port = yield* Config.option(Config.Port('AUTH_PORT'))
		const origin = pipe(
			domain,
			Option.map(Struct.get('auth')),
			Option.orElse(() => Option.map(port, local => new URL(`http://127.0.0.1:${local}`)))
		)
		function connect(headers: Headers.Headers) {
			return Option.match(origin, {
				onNone: () =>
					Effect.fail(
						AuthError.make({
							message: 'Start Gateway with --auth-port for the local Auth service.',
							reason: AuthReason.cases.Failed.make({})
						})
					),
				onSome: auth => {
					const request = identifyRequestOf(headers, 'verify')
					const upstream = new URL(RPC_PATH, auth)
					upstream.protocol = auth.protocol === 'https:' ? 'wss:' : 'ws:'
					const socket = NodeSocket.layerWebSocket(upstream.href, {
						headers: {
							origin: auth.origin,
							...(Option.isSome(domain)
								? {[GATEWAY_ADDRESS]: Option.getOrElse(request.address, Function.constant('unknown'))}
								: {}),
							...Option.getOrUndefined(Option.map(request.onBehalfOf, id => ({[ON_BEHALF_HEADER]: id}))),
							...Option.getOrUndefined(
								Option.map(request.session, secret => ({
									cookie: Cookies.toCookieHeader(
										Cookies.setUnsafe(Cookies.empty, SESSION_COOKIE, Redacted.value(secret))
									)
								}))
							)
						}
					})
					return RpcClient.layerProtocolSocket({pingTimeout: '15 seconds'}).pipe(
						Layer.provide(socket),
						Layer.provideMerge(RpcSerialization.layerSchemaBinary()),
						Layer.build,
						Effect.flatMap(context => Effect.provide(client, context))
					)
				}
			})
		}
		function watch<A, E>(headers: Headers.Headers, read: (call: Directory) => Stream.Stream<A, E>) {
			return pipe(
				connect(headers),
				Effect.map(read),
				Stream.unwrap,
				Stream.mapError(error =>
					Schema.is(AuthError)(error) || Schema.is(PeopleReadError)(error) ? error : unavailable
				)
			)
		}
		// A lost answer may follow a committed change. Never reconnect and replay a write.
		function once<A, E>(headers: Headers.Headers, write: (call: Directory) => Effect.Effect<A, E>) {
			return pipe(
				connect(headers),
				Effect.flatMap(write),
				Effect.scoped,
				Effect.mapError(error =>
					Schema.is(AuthError)(error)
						? error
						: AuthError.make({
								message: 'Couldn’t confirm the change. Check the updated list before trying again.',
								reason: AuthReason.cases.Failed.make({})
							})
				)
			)
		}
		return DirectoryRpcs.of({
			'people.account': (_, options) => watch(options.headers, call => call('people.account', undefined)),
			'people.admit': (input, options) => once(options.headers, call => call('people.admit', input)),
			'people.remove': (input, options) => once(options.headers, call => call('people.remove', input)),
			'people.watch': (_, options) => watch(options.headers, call => call('people.watch', undefined)),
			'sessions.end': (input, options) => once(options.headers, call => call('sessions.end', input)),
			'sessions.requests': (input, options) => watch(options.headers, call => call('sessions.requests', input)),
			'sessions.watch': (_, options) => watch(options.headers, call => call('sessions.watch', undefined))
		})
	})
)
