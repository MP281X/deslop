import {Effect, Option, Predicate, Schema} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {AuthError, CurrentAdmin, failureOptions} from '@deslop/runtime/shared/auth'

import {Callback, CONNECT_PATH, ConnectParams, ServerParams} from './contract.ts'
import {flowLifetime} from './flow.ts'
import {Grants} from './server.ts'

import type {ServerId} from '#connections/contract.ts'
import {failureMessage} from '#connections/contract.ts'
import {describe} from '#connections/failure.ts'
import type {ConnectionFailure} from '#connections/failure.ts'
import {clientMetadata} from '#connections/metadata.ts'
import {gatewayUrl} from '#connections/server.ts'
import {Gateway} from '#gateway/server.ts'

const COOKIE = {httpOnly: true, path: '/', sameSite: 'lax', secure: true} as const

// A step's answer is never cached, and its address is read inside it, so every malformed one gets the same answer.
function returning<E extends ConnectionFailure, R>(step: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
	return step.pipe(
		Effect.tapError(error =>
			Effect.logWarning(`The sign-in step could not be completed: ${failureMessage(describe(error))}`)
		),
		Effect.catch(error => {
			// Nothing was touched, so the servers page would explain nothing.
			if (Predicate.isTagged(error, 'SchemaError')) {
				return Effect.succeed(HttpServerResponse.text('This sign-in address is not valid', {status: 400}))
			}
			if (Schema.is(AuthError)(error) && !Predicate.isTagged(error.reason, 'Failed')) {
				return Effect.succeed(HttpServerResponse.text(error.message, failureOptions(error)))
			}
			return Effect.succeed(
				HttpServerResponse.text('This sign-in expired or could not be verified. Return to Gateway and sign in again.', {
					status: 400
				})
			)
		}),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

// The client document is public, as providers fetch it; connecting a server is an admin's.
export const grantsHttp = layerHttp(
	Effect.gen(function* () {
		const grants = yield* Grants
		const gateway = yield* Gateway
		// A provider the gateway registered with answers at its server's own callback; one using the metadata document at the shared one.
		const callback = Effect.fnUntraced(function* (server: Option.Option<ServerId>) {
			const request = yield* HttpServerRequest.HttpServerRequest
			const params = yield* HttpServerRequest.schemaSearchParams(Callback)
			return HttpServerResponse.expireCookieUnsafe(
				HttpServerResponse.redirect(
					yield* grants.complete(
						params,
						server,
						yield* CurrentAdmin,
						request.cookies[`__Host-mcp-${params.state}`] ?? '',
						(target, commit) => gateway.connected(target, request.headers, Option.some(commit))
					)
				),
				`__Host-mcp-${params.state}`,
				COOKIE
			)
		})
		return [
			route.public(
				'GET',
				'/oauth/client.json',
				Effect.succeed(HttpServerResponse.jsonUnsafe(clientMetadata(yield* gatewayUrl)))
			),
			route.admin(
				'GET',
				CONNECT_PATH,
				returning(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						const started = yield* grants.begin(
							yield* HttpServerRequest.schemaSearchParams(ConnectParams),
							yield* CurrentAdmin,
							(target, commit) => gateway.connected(target, request.headers, Option.some(commit))
						)
						if (Option.isNone(started.flow)) return HttpServerResponse.redirect(started.url)
						return HttpServerResponse.setCookieUnsafe(
							HttpServerResponse.redirect(started.url),
							`__Host-mcp-${started.flow.value.state}`,
							started.flow.value.cookie,
							{...COOKIE, maxAge: flowLifetime}
						)
					})
				)
			),
			route.admin('GET', '/oauth/callback', returning(callback(Option.none()))),
			route.admin(
				'GET',
				'/oauth/callback/:id',
				ServerParams.pipe(
					HttpRouter.schemaParams,
					Effect.flatMap(params => callback(Option.some(params.id))),
					returning
				)
			)
		]
	})
)
