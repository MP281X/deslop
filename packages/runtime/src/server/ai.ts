import {AnthropicClient, AnthropicLanguageModel} from '@effect/ai-anthropic'

import type {Cause} from 'effect'
import {Context, Effect, Layer, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {AiError} from 'effect/ai'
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

// A refused request's answer, Gateway's own unless it names a type, as every provider's does.
export const Refusal = Schema.fromJsonString(
	Schema.Struct({error: Schema.Struct({message: Schema.String, type: Schema.OptionFromOptionalKey(Schema.String)})})
)

// Our own words for why the AI did not answer, Gateway's instruction first. What a provider says is never shown.
export function aiFailure(cause: AiError.AiError | AiUnavailableError | Cause.TimeoutError) {
	if (Predicate.isTagged(cause, 'AiUnavailableError')) return Option.some(cause.message)
	if (Predicate.isTagged(cause, 'TimeoutError')) return Option.none()
	return pipe(
		Schema.decodeUnknownOption(Schema.Struct({http: Schema.Struct({body: Refusal})}))(cause.reason),
		Option.map(refusal => refusal.http.body.error),
		Option.filter(error => Option.isNone(error.type)),
		Option.map(Struct.get('message')),
		Option.orElse(() =>
			Option.liftPredicate('Check your Anthropic key in Gateway.', () =>
				Predicate.isTagged(cause.reason, 'AuthenticationError')
			)
		)
	)
}

// Whether the person's AI account is why, as with no key, one that is refused or no credit: asking again changes nothing until they see to it.
export function isAccountFailure(
	cause: AiError.AiError | AiUnavailableError | Cause.TimeoutError | Schema.SchemaError
) {
	return (
		Predicate.isTagged(cause, 'AiUnavailableError') ||
		Schema.is(
			Schema.Struct({
				reason: Schema.Struct({
					http: Schema.Struct({response: Schema.Struct({status: Schema.Literals([401, 402, 403])})})
				})
			})
		)(cause)
	)
}

export class AiGateway extends Context.Service<AiGateway>()('@deslop/runtime/server/ai/AiGateway', {
	make: Effect.gen(function* () {
		const app = Schema.decodeOption(AiApp)(yield* appName)
		const domain = (yield* Origins).domain
		return {
			apiUrl: pipe(
				domain,
				Effect.fromOption(() => AiUnavailableError.make({message: 'AI processing is unavailable.'})),
				Effect.map(found => new URL('/ai', found.gateway).href)
			),
			// Gateway knows an app on its own machine by its address, and charges the owner's own key.
			authorize: (client: HttpClient.HttpClient) =>
				Option.match(app, {
					onNone: () => client,
					onSome: label => HttpClient.mapRequest(client, HttpClientRequest.setHeader(AI_APP_HEADER, label))
				})
		}
	})
}) {
	static readonly languageModel = Effect.fnUntraced(function* (options: {
		maxTokens: number
		structuredOutputs?: boolean
	}) {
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
	static readonly layer = Layer.effect(this, this.make)
}
