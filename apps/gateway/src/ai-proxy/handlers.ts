import {Effect, String} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CurrentUser, failureOptions} from '@deslop/runtime/shared/auth'

import {AiProxy} from './server.ts'

// The AI SDKs read a refusal from JSON, so the member gate answers in their shape.
export const aiProxyHttp = layerHttp(
	Effect.map(AiProxy, ai => [
		route.member(
			'*',
			'/ai/*',
			Effect.gen(function* () {
				const rest = String.slice((yield* HttpServerRequest.HttpServerRequest).url, '/ai/'.length)
				// Only the read of the saved key fails so, before anything is sent. Caught here, so the proxy's own span says why.
				return yield* Effect.catchTag(ai.proxy(yield* CurrentUser, rest), 'AuthError', error =>
					Effect.succeed(
						HttpServerResponse.jsonUnsafe(
							{error: {message: 'Your saved keys could not be read. No request was sent.'}},
							failureOptions(error)
						)
					)
				)
			}),
			{
				refused: error =>
					HttpServerResponse.jsonUnsafe(
						{error: {message: 'AI access could not be verified. Check your sign-in or try again shortly.'}},
						failureOptions(error)
					)
			}
		)
	])
)
