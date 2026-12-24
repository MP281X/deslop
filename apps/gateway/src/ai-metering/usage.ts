import {Array, Effect, Function, Option, Schema, String, Struct, pipe} from 'effect'

import {AiModelId, CLAUDE_INPUT_USD, SNAPSHOT_DATE} from '@deslop/runtime/shared/ai'

import type {AiUse} from './contract.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

const Count = Schema.Finite.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)))

const Message = Schema.fromJsonString(
	Schema.Struct({
		model: AiModelId,
		usage: Schema.Struct({
			cache_creation_input_tokens: Count,
			cache_read_input_tokens: Count,
			input_tokens: Schema.Finite,
			output_tokens: Schema.Finite
		})
	})
)

// OpenCode names who paid; an answer that names nobody is not counted.
const Generated = Schema.fromJsonString(
	Schema.Struct({
		modelVersion: Schema.OptionFromOptionalKey(AiModelId),
		usageMetadata: Schema.Struct({
			candidatesTokenCount: Count,
			cost: Schema.OptionFromOptionalKey(Schema.Finite),
			opencode: Schema.OptionFromOptionalKey(
				Schema.Struct({billing_source: Schema.String, estimated: Schema.OptionFromOptional(Schema.Boolean)})
			),
			promptTokenCount: Count,
			thoughtsTokenCount: Count
		})
	})
)

type Use = AiUse & {readonly model: Option.Option<AiModelId>}

// A call its provider took but whose answer said nothing of its use: it still counts, at an unknown price.
export const UNKNOWN = {
	costUncertain: true,
	costUsd: 0,
	model: Option.none(),
	tokens: 0,
	tokensUncertain: true
} satisfies Use

// Claude's own price for what the answer says it used, always an estimate; an answer can name its model with a date after the id it was asked by.
const messageUse = Effect.fnUntraced(function* (answer: string) {
	const message = yield* Schema.decodeEffect(Message)(answer)
	const input =
		message.usage.input_tokens + message.usage.cache_read_input_tokens + message.usage.cache_creation_input_tokens
	const cost = pipe(
		Struct.keys(CLAUDE_INPUT_USD),
		Array.findFirst(id => id === String.replace(message.model, SNAPSHOT_DATE, '')),
		Option.map(
			id =>
				((message.usage.input_tokens +
					message.usage.cache_read_input_tokens * 0.1 +
					message.usage.cache_creation_input_tokens * 1.25 +
					message.usage.output_tokens * 5) *
					CLAUDE_INPUT_USD[id][input > 100_000 ? 'long' : 'base']) /
				1_000_000
		)
	)
	return Option.some<Use>({
		costUncertain: true,
		costUsd: Option.getOrElse(cost, Function.constant(0)),
		model: Option.some(message.model),
		tokens: input + message.usage.output_tokens,
		tokensUncertain: false
	})
})

const generatedUse = Effect.fnUntraced(function* (answer: string) {
	const generated = yield* Schema.decodeEffect(Generated)(answer)
	return Option.map(generated.usageMetadata.opencode, billing => ({
		costUncertain:
			Option.isNone(generated.usageMetadata.cost) ||
			billing.billing_source === 'byok' ||
			Option.contains(billing.estimated, true),
		costUsd: Option.getOrElse(generated.usageMetadata.cost, Function.constant(0)),
		model: generated.modelVersion,
		tokens:
			generated.usageMetadata.promptTokenCount +
			generated.usageMetadata.candidatesTokenCount +
			generated.usageMetadata.thoughtsTokenCount,
		tokensUncertain: false
	}))
})

// What an answer says its call used, none for one nobody is billed for.
export function useOf(provider: AiProvider, answer: string) {
	return provider === 'anthropic' ? messageUse(answer) : generatedUse(answer)
}
