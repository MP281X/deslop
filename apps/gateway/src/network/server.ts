import {lookup} from 'node:dns'

import {NodeHttpClient} from '@effect/platform-node'
import {Agent} from '@effect/platform-node/Undici'

import {Array, Effect, FiberSet, Layer, Match, Option, Result, String, pipe} from 'effect'
import type {Context} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {NetAddress} from 'effect/net'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {isPublicAddress} from '@deslop/runtime/shared/net'

import {boundedBody} from './body.ts'

// SDK requests stop with discovery as well as with the request's own signal.
export function discoveryFetch(fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>, signal: AbortSignal) {
	return ((target, init) =>
		fetch(target, {
			...init,
			signal: AbortSignal.any([signal, ...Option.toArray(Option.fromNullishOr(init?.signal))])
		})) satisfies Context.Service.Shape<typeof FetchHttpClient.Fetch>
}

// Validate at socket lookup, not in a separate DNS preflight: a rebinding must never select a private address.
const transport = Effect.acquireRelease(
	Effect.sync(
		() =>
			new Agent({
				connect: {
					lookup: (hostname, options, callback) => {
						lookup(hostname, {all: true}, (error, addresses) => {
							if (
								error !== null ||
								Array.isArrayEmpty(addresses) ||
								!Array.every(addresses, entry => isPublicAddress(entry.address))
							) {
								callback(
									error ??
										AuthError.make({
											cause: Option.none(),
											message: 'MCP endpoints must resolve to public addresses',
											reason: AuthReason.cases.Failed.make({})
										}),
									'',
									4
								)
								return
							}
							if (options.all === true) callback(error, addresses)
							else callback(error, addresses[0]?.address ?? '', addresses[0]?.family ?? 4)
						})
					}
				}
			})
	),
	agent => Effect.promise(() => agent.destroy())
)

const layerPublicFetch = Layer.effect(
	FetchHttpClient.Fetch,
	Effect.gen(function* () {
		const fetch = yield* FetchHttpClient.Fetch
		// The SDK's fetch must answer with a Promise; each answer runs in this layer's scope.
		const answer = yield* FiberSet.makeRuntimePromise()

		const routing = {dispatcher: yield* transport, redirect: 'error'} as const
		return (input, options) =>
			answer(
				Effect.gen(function* () {
					const url = new URL(
						pipe(
							Match.value(input),
							Match.when(Match.instanceOf(Request), request => request.url),
							Match.orElse(String.String)
						)
					)
					const hostname = String.replaceAll(url.hostname, /^\[|\]$/gu, '')
					if (
						url.protocol !== 'https:' ||
						url.username !== '' ||
						url.password !== '' ||
						url.hash !== '' ||
						(Result.isSuccess(NetAddress.ipFromString(hostname)) && !isPublicAddress(hostname))
					) {
						return yield* AuthError.make({
							cause: Option.none(),
							message: 'MCP endpoints must use public HTTPS URLs',
							reason: AuthReason.cases.Failed.make({})
						})
					}

					// The most one answer from an MCP server or its sign-in provider may carry is 8 MiB; past it the body errors, whichever client reads it. An AI provider's answer never passes here: AiProxy streams it on its own client, bounded by its wait for headers and its idle gap, not in size.
					const response = yield* Effect.promise(() => fetch(input, {...options, ...routing}))
					if (response.body === null) return response
					return new Response(boundedBody(response.body), {
						headers: response.headers,
						status: response.status,
						statusText: response.statusText
					})
				})
			)
	})
)

// Fresh: a shared NodeHttpClient.layerFetch is memoized, and Auth's unguarded client would be reused here.
export const layerUpstream = Layer.fresh(NodeHttpClient.layerFetch).pipe(
	Layer.provide(Layer.succeed(NodeHttpClient.RequestInit, {redirect: 'error'})),
	Layer.provideMerge(layerPublicFetch)
)
