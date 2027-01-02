import {Array, Effect, Function, Number, Option, Schema, String, Struct, pipe} from 'effect'

import type {ClaudeModel} from '@deslop/runtime/shared/ai'

import {AiModelId, SNAPSHOT_DATE} from './contract.ts'
import type {AiUse} from './contract.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

// What each costs to read, in USD per million tokens, `long` for a prompt past 100,000 tokens; its other rates follow from this one (platform.claude.com/docs/en/about-claude/pricing). A model without its price does not compile.
const CLAUDE_INPUT_USD: Record<ClaudeModel, {readonly base: number; readonly long: number}> = {
	'claude-haiku-5-5': {base: 0.1, long: 0.5},
	'claude-sonnet-5-6': {base: 2, long: 2}
}

const Count = Schema.Finite.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)))
const OptionalCount = Schema.OptionFromNullishOr(Schema.Finite).pipe(Schema.withDecodingDefaultKey(Effect.undefined))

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
			candidatesTokenCount: OptionalCount,
			cost: Schema.OptionFromOptionalKey(Schema.Finite),
			opencode: Schema.OptionFromOptionalKey(
				Schema.Struct({billing_source: Schema.String, estimated: Schema.OptionFromOptional(Schema.Boolean)})
			),
			promptTokenCount: OptionalCount,
			thoughtsTokenCount: OptionalCount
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
	const counts = Array.getSomes([
		generated.usageMetadata.promptTokenCount,
		generated.usageMetadata.candidatesTokenCount,
		generated.usageMetadata.thoughtsTokenCount
	])
	return pipe(
		generated.usageMetadata.opencode,
		Option.filter(billing => String.isNonEmpty(String.trim(billing.billing_source))),
		Option.map(billing => ({
			costUncertain:
				Option.isNone(generated.usageMetadata.cost) ||
				String.trim(billing.billing_source) === 'byok' ||
				Option.contains(billing.estimated, true),
			costUsd: Option.getOrElse(generated.usageMetadata.cost, Function.constant(0)),
			model: generated.modelVersion,
			tokens: Number.sumAll(counts),
			tokensUncertain: Option.isNone(generated.usageMetadata.promptTokenCount)
		}))
	)
})

// What an answer says its call used, none for one nobody is billed for.
export function useOf(provider: AiProvider, answer: string) {
	return provider === 'anthropic' ? messageUse(answer) : generatedUse(answer)
}
