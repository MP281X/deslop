import {Effect, Option, Schema} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {refusedText, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {AuthError, Caller, IDENTIFY_PATH, IdentifyRequest} from '@deslop/runtime/shared/auth'

import {Identity} from './server.ts'

import {Machine} from '#machine/server.ts'

export function authResponse<E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
	return effect.pipe(
		Effect.catchIf(Schema.is(AuthError), error => Effect.succeed(refusedText(error))),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

export const identityHttp = layerHttp(
	Effect.gen(function* () {
		const identity = yield* Identity
		const machine = yield* Machine
		return [
			// Only this machine's apps ask, which the Machine proof Identity.resolve takes shows; no caller is named yet.
			route.guest(
				'POST',
				IDENTIFY_PATH,
				authResponse(
					Effect.gen(function* () {
						const app = yield* machine.app(
							(yield* HttpServerRequest.HttpServerRequest).headers,
							'Only this machine may identify callers'
						)
						const request = yield* Effect.mapError(HttpServerRequest.schemaBodyJson(IdentifyRequest), cause =>
							AuthError.make({cause: Option.some(cause), message: 'Invalid identify request', reason: 'Refused'})
						)
						return yield* HttpServerResponse.schemaJson(Caller)(yield* identity.resolve(app, request))
					})
				)
			)
		]
	})
)
