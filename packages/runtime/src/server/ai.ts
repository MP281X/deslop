import {AnthropicClient, AnthropicLanguageModel} from '@effect/ai-anthropic'

import type {Cause} from 'effect'
import {Context, Effect, Layer, Option, Predicate, Schema, pipe} from 'effect'

import {AiError} from 'effect/ai'
import {HttpClient, HttpClientRequest} from 'effect/http'

import {Origins} from '#server/origins.ts'
import {appName} from '#server/package.ts'
import {AI_APP_HEADER, AiApp} from '#shared/ai.ts'
import type {ClaudeModel} from '#shared/ai.ts'

export class AiUnavailableError extends Schema.TaggedError<AiUnavailableError, {readonly brand: unique symbol}>()(
	'AiUnavailableError',
	{
		cause: Schema.OptionFromOptional(Schema.Defect()).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
		message: Schema.String
	}
) {}

// A refusal, Gateway's own unless it names a type, as every provider's does.
export type Refusal = typeof Refusal.Type
export const Refusal = Schema.fromJsonString(
	Schema.Struct({error: Schema.Struct({message: Schema.String, type: Schema.OptionFromOptionalKey(Schema.String)})})
)

// Our own words for why the AI did not answer: Gateway's instruction, even where a provider client keeps it in an unknown error's body. What a provider says is never shown.
export function aiFailure(cause: AiError.AiError | AiUnavailableError | Cause.TimeoutError) {
	if (Predicate.isTagged(cause, 'AiUnavailableError')) return Option.some(cause.message)
	if (Predicate.isTagged(cause, 'TimeoutError') || !Schema.is(AiError.UnknownError)(cause.reason)) return Option.none()
	return pipe(
		Option.fromUndefinedOr(cause.reason.http?.body),
		Option.flatMap(Schema.decodeOption(Refusal)),
		Option.filter(body => Option.isNone(body.error.type)),
		Option.map(body => body.error.message)
	)
}

export class AiGateway extends Context.Service<
	AiGateway,
	{
		apiUrl: Effect.Effect<string, AiUnavailableError>
		authorize: (client: HttpClient.HttpClient) => HttpClient.HttpClient
	}
>()('@deslop/runtime/server/ai/AiGateway') {
	static readonly languageModel = Effect.fn('AiGateway.languageModel')(function* (options: {
		maxTokens: number
		structuredOutputs?: boolean
	}) {
		yield* Effect.annotateCurrentSpan('maxTokens', options.maxTokens)
		const gateway = yield* AiGateway
		// Gateway sends Messages to Anthropic with the person's saved API key; callers never receive it.
		const apiUrl = `${yield* gateway.apiUrl}/anthropic`
		const client = yield* AnthropicClient.make({apiUrl, transformClient: gateway.authorize})
		return yield* Effect.provideService(
			AnthropicLanguageModel.make({
				config: {
					max_tokens: options.maxTokens,
					output_config: {effort: 'high'},
					structuredOutputs: options.structuredOutputs
				},
				model: 'claude-haiku-5-5' satisfies ClaudeModel
			}),
			AnthropicClient.AnthropicClient,
			client
		)
	})
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const app = Schema.decodeOption(AiApp)(yield* appName)
			const apiUrl = pipe(
				(yield* Origins).domain,
				Option.match({
					onNone: () => Effect.fail(AiUnavailableError.make({message: 'AI processing is unavailable.'})),
					onSome: domain => Effect.succeed(new URL('/ai', domain.gateway).href)
				}),
				Effect.withSpan('AiGateway.apiUrl')
			)
			return AiGateway.of({
				apiUrl,
				// Gateway knows an app on its own machine by its address, and charges the owner's own key.
				authorize: client =>
					Option.match(app, {
						onNone: () => client,
						onSome: label => HttpClient.mapRequest(client, HttpClientRequest.setHeader(AI_APP_HEADER, label))
					})
			})
		})
	)
}
