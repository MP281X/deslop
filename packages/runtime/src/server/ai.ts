import {AnthropicClient, AnthropicLanguageModel} from '@effect/ai-anthropic'

import type {Cause} from 'effect'
import {Context, Effect, Layer, Option, Predicate, Schema, pipe} from 'effect'

import {AiError} from 'effect/ai'
import {HttpClient, HttpClientRequest} from 'effect/http'

import {Origins} from '#server/origins.ts'
import {appName} from '#server/package.ts'
import {AI_APP_HEADER, AiApp} from '#shared/ai.ts'
import {ON_BEHALF_HEADER} from '#shared/auth.ts'
import type {UserId} from '#shared/auth.ts'

export class AiUnavailableError extends Schema.TaggedError<AiUnavailableError, {readonly brand: unique symbol}>()(
	'AiUnavailableError',
	{
		cause: Schema.OptionFromOptional(Schema.Defect()).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
		message: Schema.String
	}
) {}

export type Refusal = typeof Refusal.Type
export const Refusal = Schema.fromJsonString(Schema.Struct({error: Schema.Struct({message: Schema.String})}))

// Gateway's instruction reaches the person even when a provider client keeps it in an unknown error's body.
export function aiFailure(cause: AiError.AiError | AiUnavailableError | Cause.TimeoutError) {
	if (Predicate.isTagged(cause, 'AiUnavailableError')) return Option.some(cause.message)
	if (Predicate.isTagged(cause, 'TimeoutError')) return Option.none()
	if (Schema.is(AiError.NetworkError)(cause.reason)) {
		return Option.some(cause.reason.description ?? cause.reason.message)
	}
	if (Schema.is(AiError.UnknownError)(cause.reason) && Predicate.isNotUndefined(cause.reason.http?.body)) {
		return pipe(
			Schema.decodeOption(Refusal)(cause.reason.http.body),
			Option.map(body => body.error.message),
			Option.orElseSome(() => cause.reason.message)
		)
	}
	return Option.some(cause.reason.message)
}

export class AiGateway extends Context.Service<
	AiGateway,
	{
		apiUrl: Effect.Effect<string, AiUnavailableError>
		authorize: (
			userId: UserId
		) => Effect.Effect<(client: HttpClient.HttpClient) => HttpClient.HttpClient, AiUnavailableError>
	}
>()('@deslop/runtime/server/ai/AiGateway') {
	static readonly languageModel = Effect.fn('AiGateway.languageModel')(function* (
		userId: UserId,
		options: {maxTokens: number; structuredOutputs?: boolean}
	) {
		yield* Effect.annotateCurrentSpan({maxTokens: options.maxTokens, userId})
		const gateway = yield* AiGateway
		// Gateway sends Messages to Anthropic with the person's saved API key; callers never receive it.
		const apiUrl = `${yield* gateway.apiUrl}/anthropic`
		const transformClient = yield* gateway.authorize(userId)
		const client = yield* AnthropicClient.make({apiUrl, transformClient})
		return yield* Effect.provideService(
			AnthropicLanguageModel.make({
				config: {
					max_tokens: options.maxTokens,
					output_config: {effort: 'high'},
					structuredOutputs: options.structuredOutputs
				},
				model: 'claude-haiku-5-5'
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
			const authorize = Effect.fn('AiGateway.authorize')(function* (userId: UserId) {
				yield* Effect.annotateCurrentSpan('userId', userId)
				// Gateway trusts this claim only from an app on its own machine, and charges the person's own key.
				return (client: HttpClient.HttpClient) =>
					HttpClient.mapRequest(client, request => {
						const authorized = HttpClientRequest.setHeader(request, ON_BEHALF_HEADER, userId)
						return Option.match(app, {
							onNone: () => authorized,
							onSome: label => HttpClientRequest.setHeader(authorized, AI_APP_HEADER, label)
						})
					})
			})
			return AiGateway.of({apiUrl, authorize})
		})
	)
}
