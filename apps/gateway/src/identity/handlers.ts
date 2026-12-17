import {Effect, Option, Schema} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {AuthError, AuthReason, failureOptions, IDENTIFY_PATH, IdentifyRequest} from '@deslop/runtime/shared/auth'
import {IdentityRpcs, SignedAccount} from '@deslop/runtime/shared/identity'
import {RECIPIENTS_PATH, RecipientRoles, Recipients} from '@deslop/runtime/shared/notifications'
import {Account} from '@deslop/runtime/shared/schema'

import {Identity, recipientRoles, watchIdentity} from './server.ts'

import {machineCaller} from '#tailnet/server.ts'

export function authResponse<E, R>(effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) {
	return effect.pipe(
		Effect.catchIf(Schema.is(AuthError), error =>
			Effect.succeed(HttpServerResponse.text(error.message, failureOptions(error)))
		),
		Effect.map(HttpServerResponse.setHeader('cache-control', 'no-store'))
	)
}

export const identityHandlers = IdentityRpcs.toLayer(
	Effect.map(watchIdentity, watch => ({'people.account': (_, options) => watch(options.headers)}))
)

export const identityHttp = layerHttp(
	Effect.map(Identity, identity => [
		route.public(
			'POST',
			RECIPIENTS_PATH,
			authResponse(
				Effect.gen(function* () {
					const machine = yield* machineCaller(
						(yield* HttpServerRequest.HttpServerRequest).headers,
						'Only this machine may verify devices'
					)
					const requested = yield* HttpServerRequest.schemaBodyJson(Recipients)
					return yield* HttpServerResponse.schemaJson(RecipientRoles)(yield* recipientRoles(machine, requested))
				})
			)
		),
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
					const signed = yield* identity.resolve(
						machine,
						yield* Effect.mapError(HttpServerRequest.schemaBodyJson(IdentifyRequest), cause =>
							AuthError.make({
								cause: Option.some(cause),
								message: 'Invalid identify request',
								reason: AuthReason.cases.Refused.make({})
							})
						),
						'members'
					)
					return yield* HttpServerResponse.schemaJson(Account)(SignedAccount.runtimeAccount(signed))
				})
			)
		)
	])
)
