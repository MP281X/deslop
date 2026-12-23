import {Effect, Option, Schema} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {AuthError, AuthReason, failureOptions, IDENTIFY_PATH, IdentifyRequest} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {Identity} from './server.ts'

import {machineCaller} from '#tailnet/server.ts'

export function authResponse<E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
	return effect.pipe(
		Effect.catchIf(Schema.is(AuthError), error =>
			Effect.succeed(HttpServerResponse.text(error.message, failureOptions(error)))
		),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

export const identityHttp = layerHttp(
	Effect.map(Identity, identity => [
		// Only this machine's apps ask, which the Machine proof Identity.resolve takes shows; no caller is named yet.
		route.public(
			'POST',
			IDENTIFY_PATH,
			authResponse(
				Effect.gen(function* () {
					const machine = yield* machineCaller(
						(yield* HttpServerRequest.HttpServerRequest).headers,
						'Only this machine may identify callers'
					)
					const request = yield* Effect.mapError(HttpServerRequest.schemaBodyJson(IdentifyRequest), cause =>
						AuthError.make({
							cause: Option.some(cause),
							message: 'Invalid identify request',
							reason: AuthReason.cases.Refused.make({})
						})
					)
					return yield* HttpServerResponse.schemaJson(Account)(yield* identity.resolve(machine, request))
				})
			)
		)
	])
)
