import {Effect, Option, Schema} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {AuthError, CLIENT_HEADER, IDENTIFY_PATH, IdentifyRequest, failureOptions} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'

import {Identity, isMachine, watchIdentity} from './server.ts'

import {IdentityRpcs} from '#identity/contract.ts'

export function authResponse<E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
	return effect.pipe(
		Effect.catchIf(Schema.is(AuthError), error =>
			Effect.succeed(HttpServerResponse.text(error.message, failureOptions(error, 401)))
		),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

export const identityHandlers = IdentityRpcs.toLayer(
	Effect.map(watchIdentity, watch => ({
		'people.account': (_, options) => watch(identifyRequestOf(options.headers, 'verify'))
	}))
)

export const identityHttp = HttpRouter.use(
	Effect.fnUntraced(function* (router) {
		const identity = yield* Identity
		yield* router.add(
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
									error: Option.some('access_denied'),
									message: 'Invalid identify request'
								})
							),
							'members'
						)
					)
				})
			)
		)
	})
)
