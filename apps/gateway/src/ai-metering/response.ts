import {Function, Number, Option, Result, Schema, String, Struct, pipe} from 'effect'

import {AiUsageEntry, ProviderUsage} from './contract.ts'
import {anthropicEntry, isFinalUsage, openAiEntry} from './estimate.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

// Streaming providers send token deltas as most events; only events that can carry usage, cost or Anthropic's stop need JSON decoding.
function canCarryUsage(text: string) {
	return (
		String.includes(text, '"usage"') ||
		String.includes(text, '"usageMetadata"') ||
		String.includes(text, '"cost"') ||
		String.includes(text, 'message_stop')
	)
}

export function readUsage(text: string, entry: AiUsageEntry, provider: AiProvider = 'opencode') {
	if (String.isEmpty(String.trim(text)) || text === '[DONE]' || !canCarryUsage(text)) {
		return Result.succeed({entry, finalUsage: false})
	}
	const result = Schema.decodeResult(Schema.fromJsonString(ProviderUsage))(text)
	if (Result.isFailure(result)) return Result.fail(result.failure)
	const decoded = result.success
	// Anthropic repeats cumulative counts until message_stop; an intervening error leaves them partial.
	const usage = Option.flatten(decoded.usage)
	const messageUsage = Option.flatMap(decoded.message, Struct.get('usage'))
	const responseUsage = Option.flatMap(decoded.response, response => Option.flatten(response.usage))
	const finalUsage = isFinalUsage(decoded, provider)
	const details = pipe(
		Option.flatMap(usage, Struct.get('prompt_tokens_details')),
		Option.orElse(() => Option.flatMap(usage, Struct.get('input_tokens_details'))),
		Option.orElse(() => Option.flatMap(responseUsage, Struct.get('input_tokens_details')))
	)
	const billing = pipe(
		Option.flatMap(usage, Struct.get('opencode')),
		Option.orElse(() => Option.flatMap(messageUsage, Struct.get('opencode'))),
		Option.orElse(() => Option.flatMap(decoded.usageMetadata, Struct.get('opencode')))
	)
	const cacheReadTokens = pipe(
		Option.flatMap(usage, Struct.get('cache_read_input_tokens')),
		Option.orElse(() => Option.flatMap(messageUsage, Struct.get('cache_read_input_tokens'))),
		Option.orElse(() => Option.flatMap(details, Struct.get('cached_tokens'))),
		Option.orElse(() => Option.flatMap(decoded.usageMetadata, Struct.get('cachedContentTokenCount'))),
		Option.getOrElse(() => entry.cacheReadTokens)
	)
	const cacheWriteTokens = pipe(
		Option.flatMap(usage, Struct.get('cache_creation_input_tokens')),
		Option.orElse(() => Option.flatMap(messageUsage, Struct.get('cache_creation_input_tokens'))),
		Option.orElse(() => Option.flatMap(details, Struct.get('cache_write_tokens'))),
		Option.getOrElse(() => entry.cacheWriteTokens)
	)
	const cost = pipe(
		usage,
		Option.flatMap(Struct.get('cost')),
		Option.orElse(() => Option.flatMap(messageUsage, Struct.get('cost'))),
		Option.orElse(() => Option.flatMap(decoded.usageMetadata, Struct.get('cost'))),
		Option.orElse(() => decoded.cost)
	)
	// Anthropic input excludes cached tokens; OpenAI Responses and Chat Completions include them.
	const input = pipe(
		Option.flatMap(usage, Struct.get('input_tokens')),
		Option.orElse(() => Option.flatMap(responseUsage, Struct.get('input_tokens'))),
		Option.map(tokens => {
			if (provider === 'openai' || Option.isSome(responseUsage) || Option.isSome(details)) {
				return Number.max(0, tokens - cacheReadTokens - cacheWriteTokens)
			}
			return tokens
		}),
		Option.orElse(() => Option.flatMap(messageUsage, Struct.get('input_tokens'))),
		Option.orElse(() =>
			pipe(
				usage,
				Option.flatMap(Struct.get('prompt_tokens')),
				Option.map(prompt => Number.max(0, prompt - cacheReadTokens - cacheWriteTokens))
			)
		),
		Option.orElse(() =>
			pipe(
				decoded.usageMetadata,
				Option.flatMap(Struct.get('promptTokenCount')),
				Option.map(prompt => Number.max(0, prompt - cacheReadTokens))
			)
		)
	)
	const output = pipe(
		Option.flatMap(usage, Struct.get('output_tokens')),
		Option.orElse(() => Option.flatMap(responseUsage, Struct.get('output_tokens'))),
		Option.orElse(() => Option.flatMap(messageUsage, Struct.get('output_tokens'))),
		Option.orElse(() => Option.flatMap(usage, Struct.get('completion_tokens'))),
		Option.orElse(() =>
			Option.flatMap(decoded.usageMetadata, value =>
				Option.map(
					value.candidatesTokenCount,
					count => count + Option.getOrElse(value.thoughtsTokenCount, Function.constant(0))
				)
			)
		)
	)
	const current = AiUsageEntry.revise(entry, {
		cacheReadTokens,
		cacheWriteTokens,
		costSource: Option.match(cost, {onNone: () => entry.costSource, onSome: Function.constant('provider' as const)}),
		costUsd: Option.orElse(cost, () => entry.costUsd),
		estimated: Option.match(billing, {
			onNone: () => entry.estimated,
			onSome: value => Option.contains(value.estimated, true)
		}),
		inputReported: entry.inputReported || Option.isSome(input),
		inputTokens: Option.getOrElse(input, () => entry.inputTokens),
		model: pipe(
			decoded.model,
			Option.orElse(() => Option.flatMap(decoded.response, Struct.get('model'))),
			Option.orElse(() => decoded.modelVersion),
			Option.orElse(() => Option.flatMap(decoded.message, Struct.get('model'))),
			Option.orElse(() => entry.model)
		),
		outputReported: entry.outputReported || Option.isSome(output),
		outputTokens: Option.getOrElse(output, () => entry.outputTokens),
		spendSource: pipe(
			billing,
			Option.map(Struct.get('billing_source')),
			Option.orElse(() => entry.spendSource)
		)
	})
	if (provider === 'openai') return Result.succeed(openAiEntry(decoded, entry, current, {finalUsage}))
	if (provider === 'anthropic') return Result.succeed(anthropicEntry(decoded, current, {finalUsage}))
	return Result.succeed({entry: current, finalUsage})
}
