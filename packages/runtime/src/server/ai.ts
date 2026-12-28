import {AnthropicClient, AnthropicLanguageModel} from '@effect/ai-anthropic'

import type {Cause} from 'effect'
import {Context, Effect, Layer, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {AiError} from 'effect/ai'
import {HttpClient, HttpClientRequest} from 'effect/http'

import {asMachine} from '#server/machine.ts'
import {Origins} from '#server/origins.ts'
import {Owner} from '#server/owner.ts'
import {appName} from '#server/package.ts'
import {AI_APP_HEADER, AI_PERSON_HEADER, AccountRefusal, AiApp} from '#shared/ai.ts'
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
		Option.map(Struct.get('message'))
	)
}

// Whether the person's AI account is why, as Gateway answers: asking again changes nothing until they see to it.
export function isAccountFailure(
	cause: AiError.AiError | AiUnavailableError | Cause.TimeoutError | Schema.SchemaError
) {
	return (
		Predicate.isTagged(cause, 'AiUnavailableError') ||
		Schema.is(
			Schema.Struct({reason: Schema.Struct({http: Schema.Struct({response: Schema.Struct({status: AccountRefusal})})})})
		)(cause)
	)
}

export class AiGateway extends Context.Service<AiGateway>()('@deslop/runtime/server/ai/AiGateway', {
	make: Effect.gen(function* () {
		const app = Schema.decodeOption(AiApp)(yield* appName)
		const domain = (yield* Origins).domain
		const person = (yield* Owner).person
		const known = yield* asMachine
		return {
			apiUrl: pipe(
				domain,
				Effect.fromOption(() => AiUnavailableError.make({message: 'AI processing is unavailable.'})),
				Effect.map(found => new URL('/ai', found.gateway).href)
			),
			// Gateway knows an app on its own machine by its key. In a person's copy of the app every call names them, and Gateway uses their key or none; what the admin's copy does is the admin's.
			authorize: (client: HttpClient.HttpClient) =>
				HttpClient.mapRequest(
					known(client),
					HttpClientRequest.setHeaders({
						...Option.match(app, {onNone: () => ({}), onSome: label => ({[AI_APP_HEADER]: label})}),
						...Option.match(person, {onNone: () => ({}), onSome: id => ({[AI_PERSON_HEADER]: id})})
					})
				)
		}
	})
}) {
	static readonly languageModel = Effect.fnUntraced(function* (options: {
		maxTokens: number
		model?: ClaudeModel
		structuredOutputs?: boolean
	}) {
		const gateway = yield* AiGateway
		const model = options.model ?? 'claude-haiku-5-5'
		// Gateway sends Messages to Anthropic with the person's saved API key; callers never receive it.
		const apiUrl = `${yield* gateway.apiUrl}/anthropic`
		const client = yield* AnthropicClient.make({apiUrl, transformClient: gateway.authorize})
		return yield* Effect.provideService(
			AnthropicLanguageModel.make({
				config: {
					max_tokens: options.maxTokens,
					// Sonnet writes in half the time at this effort, and loses nothing that was counted.
					output_config: {effort: model === 'claude-sonnet-5-6' ? 'medium' : 'high'},
					structuredOutputs: options.structuredOutputs
				},
				model
			}),
			AnthropicClient.AnthropicClient,
			client
		)
	})
	static readonly layer = Layer.effect(this, this.make)
}
