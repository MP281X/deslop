import {Effect, Option, Predicate, Result, Schema} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, requireAdmin} from '@deslop/runtime/server/auth'
import {AuthError, failureOptions} from '@deslop/runtime/shared/auth'

import {Callback, ConnectParams, ServerParams} from './contract.ts'
import {flowLifetime} from './flow.ts'
import {Grants, authorizeConnect} from './server.ts'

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
			if (
				Schema.is(AuthError)(error) &&
				(error.error === 'temporarily_unavailable' || error.error === 'access_denied')
			) {
				return Effect.succeed(HttpServerResponse.text(error.message, failureOptions(error, 500)))
			}
			return Effect.succeed(HttpServerResponse.redirect('/'))
		}),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

export const grantsHttp = HttpRouter.use(
	Effect.fnUntraced(function* (router: HttpRouter.HttpRouter) {
		const auth = yield* Auth
		const grants = yield* Grants
		const gateway = yield* Gateway
		yield* router.add('GET', '/oauth/client.json', HttpServerResponse.jsonUnsafe(clientMetadata(yield* gatewayUrl)))
		yield* router.add(
			'GET',
			'/oauth/connect',
			returning(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					const allowed = yield* Effect.result(
						authorizeConnect(auth.user(request.headers), HttpServerRequest.schemaSearchParams(ConnectParams))
					)
					if (Result.isFailure(allowed)) {
						if (Schema.is(AuthError)(allowed.failure)) {
							return HttpServerResponse.text(allowed.failure.message, failureOptions(allowed.failure, 401))
						}
						return yield* allowed.failure
					}
					const started = yield* grants.begin(allowed.success.params, allowed.success.admin, (target, commit) =>
						gateway.connected(target, request.headers, commit)
					)
					return Option.match(started.flow, {
						onNone: () => HttpServerResponse.redirect(started.url),
						onSome: flow =>
							HttpServerResponse.setCookieUnsafe(
								HttpServerResponse.redirect(started.url),
								`__Host-mcp-${flow.state}`,
								flow.cookie,
								{...COOKIE, maxAge: flowLifetime}
							)
					})
				})
			)
		)
		// A provider the gateway registered with answers at its server's own callback; one using the metadata document at the shared one.
		const callback = Effect.fnUntraced(function* (route: Option.Option<ServerId>) {
			const request = yield* HttpServerRequest.HttpServerRequest
			const named = yield* Effect.result(auth.user(request.headers))
			if (Result.isFailure(named)) {
				return HttpServerResponse.text(named.failure.message, failureOptions(named.failure, 401))
			}
			const user = yield* requireAdmin(named.success, 'Only an admin can manage MCP servers')
			const params = yield* HttpServerRequest.schemaSearchParams(Callback)

			return HttpServerResponse.expireCookieUnsafe(
				HttpServerResponse.redirect(
					yield* grants.complete(
						params,
						route,
						user,
						request.cookies[`__Host-mcp-${params.state}`] ?? '',
						(target, commit) => gateway.connected(target, request.headers, commit)
					)
				),
				`__Host-mcp-${params.state}`,
				COOKIE
			)
		})
		yield* router.add('GET', '/oauth/callback', returning(callback(Option.none())))
		yield* router.add(
			'GET',
			'/oauth/callback/:id',
			returning(Effect.flatMap(HttpRouter.schemaParams(ServerParams), params => callback(Option.some(params.id))))
		)
	})
)
