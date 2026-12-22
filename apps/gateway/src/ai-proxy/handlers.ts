import {Array, Effect, Option, Schema, Stream, String, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {AuthError, CurrentUser, failureOptions} from '@deslop/runtime/shared/auth'

import {AiKeyState, AiProvider, AiProxyRpcs, fixedKeyRows} from './contract.ts'
import {KEYS} from './mcp-app.ts'
import {AiProxy} from './server.ts'
import {keysAnswer} from './web.ts'

import {AiMetering, EVERYONE} from '#ai-metering/server.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import {usageOf} from '#usage/screen.ts'

const listAiKeys = Tool.make('list_ai_keys', {
	dependencies: [CurrentUser],
	description:
		'Use when the user asks which AI provider keys they saved in Gateway or why their AI calls are refused; lists OpenCode, Anthropic and OpenAI, each Not set, Untested until a call uses it, Accepted or Refused.',
	failure: AuthError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({keys: Schema.Array(AiKeyState)})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(KEYS))

export const aiProxyTools = Toolkit.make(
	listAiKeys,
	// The keys page's rows for list_ai_keys's answer: the masked keys are read for the caller here and reach only the view.
	resultView(listAiKeys, KEYS, {dependencies: [CurrentUser]}),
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
	Effect.gen(function* () {
		const ai = yield* AiProxy
		const metering = yield* AiMetering
		const rows = Effect.fnUntraced(function* () {
			return fixedKeyRows(yield* ai.keys((yield* CurrentUser).id))
		})
		return {
			list_ai_keys: Effect.fnUntraced(function* () {
				return {keys: Array.map(yield* rows(), row => AiKeyState.make(Struct.pick(row, ['name', 'provider', 'state'])))}
			}),
			list_ai_keys_view: Effect.fnUntraced(function* () {
				const keys = yield* rows()
				const user = yield* CurrentUser
				const spend = Option.map(
					yield* Stream.runHead(metering.usage(user.admin ? EVERYONE : user.id, SPEND_RANGE)).pipe(
						Effect.option,
						Effect.map(Option.flatten)
					),
					window => usageOf(window, SPEND_RANGE)
				)
				return yield* renderMcp(h => keysAnswer(h, keys, spend))
			}),
			remove_ai_key: Effect.fnUntraced(function* (input) {
				yield* ai.removeKey((yield* CurrentUser).id, {
					id: Option.none(),
					provider: input.provider,
					revoke: Option.none()
				})
				return {provider: input.provider}
			})
		}
	})
)

export const aiProxyHandlers = AiProxyRpcs.toLayer(
	Effect.gen(function* () {
		const ai = yield* AiProxy
		return AiProxyRpcs.of({
			'ai-proxy.key': () => Stream.unwrap(Effect.map(CurrentUser, user => ai.key(user.id))),
			'ai-proxy.removeKey': Effect.fnUntraced(function* (input) {
				yield* ai.removeKey((yield* CurrentUser).id, input)
			}),
			'ai-proxy.restoreKey': Effect.fnUntraced(function* (input) {
				yield* ai.restoreKey((yield* CurrentUser).id, input)
			}),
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
						failureOptions(error)
					)
			}
		)
	])
)
