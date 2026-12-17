import {Array, Effect, Option, Schema, Stream, String, Struct, Tuple, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {McpFragment, appOnly, appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import {AuthError, AuthReason, CurrentUser, failureOptions} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {AiKeyState, AiProvider, AiProxyRpcs, fixedKeyRows} from './contract.ts'
import {KEYS, keyCalls, keysView} from './mcp-app.ts'
import {AiProxy} from './server.ts'

const listAiKeys = Tool.make('list_ai_keys', {
	dependencies: [CurrentUser],
	description:
		'Use when the user asks which AI provider keys they saved in Gateway or why their AI calls are refused; lists OpenCode, Anthropic and OpenAI with whether each key is saved and was last accepted.',
	failure: AuthError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({keys: Schema.Array(AiKeyState)})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(KEYS))

export const aiProxyTools = Toolkit.make(
	listAiKeys,
	// The keys page's first view: list_ai_keys's answer, drawn as the model received it.
	resultView(listAiKeys, KEYS),
	// The keys page's rows read again, with one saved key's removal being confirmed; only the page offers it.
	Tool.make('ai_key_rows', {
		dependencies: [CurrentUser],
		description: 'The AI keys page’s rows, for the AI keys page.',
		failure: AuthError,
		parameters: Schema.Struct({
			remove: Schema.OptionFromOptionalKey(
				AiProvider.annotate({description: 'The provider whose key removal is being confirmed.'})
			)
		}),
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(KEYS)),
	// The page's confirmed removal, after the user's own second tap; it answers with the rows read afterwards.
	Tool.make('remove_ai_key_rows', {
		dependencies: [CurrentUser],
		description: 'Remove one of the person’s provider keys, for the AI keys page.',
		failure: AuthError,
		parameters: Schema.Struct({provider: AiProvider}),
		success: McpFragment
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(KEYS)),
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

// Each key with what its buttons send back.
const withCalls = Effect.fnUntraced(function* (keys: readonly AiKeyState[]) {
	return yield* pipe(
		keys,
		Effect.forEach(key => Effect.map(keyCalls(key.provider), calls => Tuple.make(key, calls)), {concurrency: 1}),
		Effect.mapError(cause =>
			AuthError.make({
				cause: Option.some(cause),
				message: 'Cannot draw the AI keys page',
				reason: AuthReason.cases.Failed.make({})
			})
		)
	)
})

export const aiProxyToolHandlers = aiProxyTools.toLayer(
	Effect.map(AiProxy, ai => {
		const states = Effect.fnUntraced(function* (owner: UserId) {
			return Array.map(fixedKeyRows(yield* ai.keys(owner)), row =>
				AiKeyState.make(Struct.pick(row, ['name', 'problem', 'provider', 'saved']))
			)
		})
		const rows = Effect.fnUntraced(function* (asking: Option.Option<AiProvider>) {
			const keys = yield* withCalls(yield* states((yield* CurrentUser).id))
			return yield* renderMcp(h => keysView(h, keys, {asking}))
		})
		return {
			ai_key_rows: input => rows(input.remove),
			list_ai_keys: Effect.fnUntraced(function* () {
				return {keys: yield* states((yield* CurrentUser).id)}
			}),
			list_ai_keys_view: Effect.fnUntraced(function* (input) {
				const keys = yield* withCalls(input.result.keys)
				return yield* renderMcp(h => keysView(h, keys, {asking: Option.none()}))
			}),
			remove_ai_key: Effect.fnUntraced(function* (input) {
				yield* ai.removeKey((yield* CurrentUser).id, input.provider)
				return {provider: input.provider}
			}),
			remove_ai_key_rows: Effect.fnUntraced(function* (input) {
				yield* ai.removeKey((yield* CurrentUser).id, input.provider)
				return yield* rows(Option.none())
			})
		}
	})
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
						failureOptions(error)
					)
			}
		)
	])
)
