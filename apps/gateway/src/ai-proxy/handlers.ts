import {Effect, Schema, Stream, String} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {AuthError, CurrentUser, failureOptions} from '@deslop/runtime/shared/auth'

import {AiProvider, AiProxyRpcs} from './contract.ts'
import {AiProxy} from './server.ts'

export const aiProxyTools = Toolkit.make(
	Tool.make('remove_ai_key', {
		dependencies: [CurrentUser],
		description:
			'Use when the user asks to remove their OpenCode, Anthropic or OpenAI credential; stops their calls using that key.',
		failure: AuthError,
		parameters: Schema.Struct({provider: AiProvider}),
		success: Schema.Struct({provider: AiProvider})
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
)

export const aiProxyToolHandlers = aiProxyTools.toLayer(
	Effect.map(AiProxy, ai => ({
		remove_ai_key: Effect.fnUntraced(function* (input) {
			yield* ai.removeKey((yield* CurrentUser).id, input.provider)
			return {provider: input.provider}
		})
	}))
)

export const aiProxyHandlers = AiProxyRpcs.toLayer(
	Effect.gen(function* () {
		const ai = yield* AiProxy
		return AiProxyRpcs.of({
			'ai-proxy.key': () => Stream.unwrap(Effect.map(CurrentUser, user => ai.key(user.id))),
			'ai-proxy.setKey': Effect.fnUntraced(function* (input) {
				yield* ai.setKey((yield* CurrentUser).id, input)
			})
		})
	})
)

// The AI SDKs read a refusal from JSON, so the member gate answers in their shape.
export const aiProxyHttp = layerHttp(
	Effect.map(AiProxy, ai => [
		route.member(
			'*',
			'/ai/*',
			Effect.gen(function* () {
				const rest = String.slice((yield* HttpServerRequest.HttpServerRequest).url, '/ai/'.length)
				return yield* ai.proxy(yield* CurrentUser, rest)
			}),
			{
				refused: error =>
					HttpServerResponse.jsonUnsafe(
						{error: {message: 'AI access could not be verified. Check your sign-in or try again shortly.'}},
						failureOptions(error, 401)
					)
			}
		)
	])
)
