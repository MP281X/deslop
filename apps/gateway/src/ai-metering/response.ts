import {Function, Number, Option, Result, Schema, String, pipe} from 'effect'

import {ProviderUsage} from './contract.ts'
import type {AiUsageEntry} from './contract.ts'
import {anthropicEntry, isFinalUsage, openAiEntry} from './estimate.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

export function readUsage(text: string, entry: AiUsageEntry, provider: AiProvider = 'opencode') {
	if (String.isEmpty(String.trim(text)) || text === '[DONE]') return Result.succeed({entry, finalUsage: false})
	const result = Schema.decodeResult(Schema.fromJsonString(ProviderUsage))(text)
	if (Result.isFailure(result)) return Result.fail(result.failure)
	const decoded = result.success
	// Anthropic repeats cumulative counts until message_stop; an intervening error leaves them partial.
	const usage = Option.flatten(decoded.usage)
	const messageUsage = Option.flatMap(decoded.message, message => message.usage)
	const responseUsage = Option.flatMap(decoded.response, response => Option.flatten(response.usage))
	const finalUsage = isFinalUsage(decoded, provider)
	const details = pipe(
		Option.flatMap(usage, value => value.prompt_tokens_details),
		Option.orElse(() => Option.flatMap(usage, value => value.input_tokens_details)),
		Option.orElse(() => Option.flatMap(responseUsage, value => value.input_tokens_details))
	)
	const billing = pipe(
		Option.flatMap(usage, value => value.opencode),
		Option.orElse(() => Option.flatMap(messageUsage, value => value.opencode)),
		Option.orElse(() => Option.flatMap(decoded.usageMetadata, value => value.opencode))
	)
	const cacheReadTokens = pipe(
		Option.flatMap(usage, value => value.cache_read_input_tokens),
		Option.orElse(() => Option.flatMap(messageUsage, value => value.cache_read_input_tokens)),
		Option.orElse(() => Option.flatMap(details, value => value.cached_tokens)),
		Option.orElse(() => Option.flatMap(decoded.usageMetadata, value => value.cachedContentTokenCount)),
		Option.getOrElse(() => entry.cacheReadTokens)
	)
	const cacheWriteTokens = pipe(
		Option.flatMap(usage, value => value.cache_creation_input_tokens),
		Option.orElse(() => Option.flatMap(messageUsage, value => value.cache_creation_input_tokens)),
		Option.orElse(() => Option.flatMap(details, value => value.cache_write_tokens)),
		Option.getOrElse(() => entry.cacheWriteTokens)
	)
	const cost = pipe(
		usage,
		Option.flatMap(value => value.cost),
		Option.orElse(() => Option.flatMap(messageUsage, value => value.cost)),
		Option.orElse(() => Option.flatMap(decoded.usageMetadata, value => value.cost)),
		Option.orElse(() => decoded.cost)
	)
	// Anthropic input excludes cached tokens; OpenAI Responses and Chat Completions include them.
	const input = pipe(
		Option.flatMap(usage, value => value.input_tokens),
		Option.orElse(() => Option.flatMap(responseUsage, value => value.input_tokens)),
		Option.map(tokens => {
			if (provider === 'openai' || Option.isSome(responseUsage) || Option.isSome(details)) {
				return Number.max(0, tokens - cacheReadTokens - cacheWriteTokens)
			}
			return tokens
		}),
		Option.orElse(() => Option.flatMap(messageUsage, value => value.input_tokens)),
		Option.orElse(() =>
			pipe(
				usage,
				Option.flatMap(value => value.prompt_tokens),
				Option.map(prompt => Number.max(0, prompt - cacheReadTokens - cacheWriteTokens))
			)
		),
		Option.orElse(() =>
			pipe(
				decoded.usageMetadata,
				Option.flatMap(value => value.promptTokenCount),
				Option.map(prompt => Number.max(0, prompt - cacheReadTokens))
			)
		)
	)
	const output = pipe(
		Option.flatMap(usage, value => value.output_tokens),
		Option.orElse(() => Option.flatMap(responseUsage, value => value.output_tokens)),
		Option.orElse(() => Option.flatMap(messageUsage, value => value.output_tokens)),
		Option.orElse(() => Option.flatMap(usage, value => value.completion_tokens)),
		Option.orElse(() =>
			Option.flatMap(decoded.usageMetadata, value =>
				Option.map(
					value.candidatesTokenCount,
					count => count + Option.getOrElse(value.thoughtsTokenCount, Function.constant(0))
				)
			)
		)
	)
	const current: AiUsageEntry = {
		...entry,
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
			Option.orElse(() => Option.flatMap(decoded.response, response => response.model)),
			Option.orElse(() => decoded.modelVersion),
			Option.orElse(() => Option.flatMap(decoded.message, value => value.model)),
			Option.orElse(() => entry.model)
		),
		outputReported: entry.outputReported || Option.isSome(output),
		outputTokens: Option.getOrElse(output, () => entry.outputTokens),
		spendSource: pipe(
			billing,
			Option.map(value => value.billing_source),
			Option.orElse(() => entry.spendSource)
		)
	}
	if (provider === 'openai') return Result.succeed(openAiEntry(decoded, entry, current, {finalUsage}))
	if (provider === 'anthropic') return Result.succeed(anthropicEntry(decoded, current, {finalUsage}))
	return Result.succeed({entry: current, finalUsage})
}
