import {Effect, Option, Schema} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {identifyRequestOf, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {
	AuthError,
	AuthReason,
	CLIENT_HEADER,
	failureOptions,
	IDENTIFY_PATH,
	IdentifyRequest
} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {Identity, isMachine, watchIdentity} from './server.ts'

import {IdentityRpcs} from '#identity/contract.ts'

export function authResponse<E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
	return effect.pipe(
		Effect.catchIf(Schema.is(AuthError), error =>
			Effect.succeed(HttpServerResponse.text(error.message, failureOptions(error)))
		),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

export const identityHandlers = IdentityRpcs.toLayer(
	Effect.map(watchIdentity, watch => ({
		'people.account': (_, options) => watch(identifyRequestOf(options.headers, 'verify'))
	}))
)

export const identityHttp = layerHttp(
	Effect.map(Identity, identity => [
		// Only this machine's apps ask; the route itself checks that, as no caller is named yet.
		route.public(
			'POST',
			IDENTIFY_PATH,
			authResponse(
				Effect.gen(function* () {
					if (!isMachine((yield* HttpServerRequest.HttpServerRequest).headers[CLIENT_HEADER] ?? '')) {
						return HttpServerResponse.text('Only this machine may identify callers', {status: 403})
					}
					return yield* HttpServerResponse.schemaJson(Account)(
						yield* identity.resolve(
							yield* Effect.mapError(HttpServerRequest.schemaBodyJson(IdentifyRequest), cause =>
								AuthError.make({
									cause: Option.some(cause),
									message: 'Invalid identify request',
									reason: AuthReason.cases.Refused.make({})
								})
							),
							'members'
						)
					)
				})
			)
		)
	])
)
