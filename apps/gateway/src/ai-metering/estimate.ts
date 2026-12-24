import {Array, Function, Option, Record, String, Struct, pipe} from 'effect'

import {CLAUDE_INPUT_USD, SNAPSHOT_DATE} from '@deslop/runtime/shared/ai'

import {AiUsageEntry} from './contract.ts'
import type {ProviderUsage} from './contract.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

// OpenAI's standard USD per million tokens (developers.openai.com/api/docs/pricing), checked 2026-12-24. The pro models read no cheaper from the cache.
const OPENAI_RATES: Record<string, {cached: number; input: number; longContext: boolean; output: number}> = {
	'gpt-4.1': {cached: 0.5, input: 2, longContext: false, output: 8},
	'gpt-4.1-mini': {cached: 0.1, input: 0.4, longContext: false, output: 1.6},
	'gpt-4o': {cached: 1.25, input: 2.5, longContext: false, output: 10},
	'gpt-4o-mini': {cached: 0.075, input: 0.15, longContext: false, output: 0.6},
	'gpt-5.1': {cached: 0.125, input: 1.25, longContext: false, output: 10},
	'gpt-5.2': {cached: 0.175, input: 1.75, longContext: false, output: 14},
	'gpt-5.2-pro': {cached: 21, input: 21, longContext: false, output: 168},
	'gpt-5.4': {cached: 0.25, input: 2.5, longContext: true, output: 15},
	'gpt-5.4-mini': {cached: 0.075, input: 0.75, longContext: false, output: 4.5},
	'gpt-5.4-nano': {cached: 0.02, input: 0.2, longContext: false, output: 1.25},
	'gpt-5.4-pro': {cached: 30, input: 30, longContext: true, output: 180},
	'gpt-5.5': {cached: 0.5, input: 5, longContext: true, output: 30},
	'gpt-5.5-pro': {cached: 30, input: 30, longContext: true, output: 180},
	'gpt-5.6-luna': {cached: 0.02, input: 0.2, longContext: true, output: 1.2},
	'gpt-5.6-sol': {cached: 0.5, input: 5, longContext: true, output: 30},
	'gpt-5.6-terra': {cached: 0.2, input: 2, longContext: true, output: 12},
	'gpt-6-astra': {cached: 1, input: 10, longContext: true, output: 50},
	'gpt-6-luna': {cached: 0.01, input: 0.1, longContext: true, output: 0.5},
	'gpt-6-sol': {cached: 0.2, input: 2, longContext: true, output: 10},
	'gpt-6.1-sol': {cached: 0.1, input: 2, longContext: true, output: 10},
	'gpt-6.1-terra': {cached: 0.05, input: 1, longContext: true, output: 5},
	'gpt-6.2-astra': {cached: 0.4, input: 8, longContext: true, output: 40},
	'gpt-6.2-sol': {cached: 0.1, input: 2, longContext: true, output: 10},
	'gpt-6.3-astra': {cached: 0.4, input: 8, longContext: true, output: 40}
}

// Anthropic's usage is final at its `message_stop` or on a whole `message`; the others once an output count or a cost has arrived.
export function isFinalUsage(decoded: ProviderUsage, provider: AiProvider) {
	const usage = Option.flatten(decoded.usage)
	const responseUsage = Option.flatMap(decoded.response, response => Option.flatten(response.usage))
	if (provider === 'anthropic') {
		return (
			Option.contains(decoded.type, 'message_stop') ||
			(Option.contains(decoded.type, 'message') && Option.isSome(usage))
		)
	}
	return (
		Option.isSome(decoded.cost) ||
		Option.exists(
			usage,
			value => Option.isSome(value.output_tokens) || Option.isSome(value.completion_tokens) || Option.isSome(value.cost)
		) ||
		Option.exists(responseUsage, value => Option.isSome(value.output_tokens)) ||
		Option.exists(
			decoded.usageMetadata,
			value => Option.isSome(value.candidatesTokenCount) || Option.isSome(value.cost)
		)
	)
}

export function openAiEntry(
	decoded: ProviderUsage,
	entry: AiUsageEntry,
	current: AiUsageEntry,
	options: {readonly finalUsage: boolean}
) {
	const usage = Option.flatten(decoded.usage)
	const responseUsage = Option.flatMap(decoded.response, response => Option.flatten(response.usage))
	// An answer names its model by its dated snapshot, which costs what the model does.
	const rates = Option.flatMap(current.model, model =>
		Record.get(OPENAI_RATES, String.replace(model, SNAPSHOT_DATE, ''))
	)
	if (!(
		Option.exists(
			usage,
			value =>
				(Option.isSome(value.input_tokens) || Option.isSome(value.prompt_tokens)) &&
				(Option.isSome(value.output_tokens) || Option.isSome(value.completion_tokens))
		) || Option.exists(responseUsage, value => Option.isSome(value.input_tokens) && Option.isSome(value.output_tokens))
	)) {
		return {entry: current, finalUsage: options.finalUsage}
	}
	const estimatedCost = Option.map(rates, rate => {
		const long = rate.longContext && current.inputTokens + current.cacheReadTokens + current.cacheWriteTokens > 272_000
		// Where long prompts cost more, those above 272K input tokens double input and cache rates and multiply output by 1.5.
		return (
			((current.inputTokens * rate.input +
				current.cacheReadTokens * rate.cached +
				current.cacheWriteTokens * rate.input * 1.25) *
				(long ? 2 : 1) +
				current.outputTokens * rate.output * (long ? 1.5 : 1)) /
			1_000_000
		)
	})
	// Events without final usage retain the last complete estimate, never turn it into zero spend.
	return {
		entry: AiUsageEntry.revise(current, {
			costSource: Option.match(estimatedCost, {
				onNone: () => entry.costSource,
				onSome: Function.constant('estimated' as const)
			}),
			costUsd: Option.orElse(estimatedCost, () => entry.costUsd),
			estimated: true,
			spendSource: Option.some('openai' as const)
		}),
		finalUsage: options.finalUsage
	}
}

export function anthropicEntry(decoded: ProviderUsage, current: AiUsageEntry, options: {readonly finalUsage: boolean}) {
	const usage = Option.flatten(decoded.usage)
	const messageUsage = Option.flatMap(decoded.message, Struct.get('usage'))
	if (Option.isNone(usage) && Option.isNone(messageUsage)) {
		return {entry: current, finalUsage: options.finalUsage}
	}
	const long = current.inputTokens + current.cacheReadTokens + current.cacheWriteTokens > 100_000
	// An answer can name its model with a date after the id it was asked by.
	const costUsd = pipe(
		current.model,
		Option.flatMap(model =>
			Array.findFirst(Struct.keys(CLAUDE_INPUT_USD), id => id === String.replace(model, SNAPSHOT_DATE, ''))
		),
		Option.map(id => {
			const rate = CLAUDE_INPUT_USD[id]
			return (
				((current.inputTokens +
					current.cacheReadTokens * 0.1 +
					current.cacheWriteTokens * 1.25 +
					current.outputTokens * 5) *
					(long ? rate.long : rate.base)) /
				1_000_000
			)
		})
	)
	return {
		entry: AiUsageEntry.revise(current, {
			costSource: Option.isSome(costUsd) ? ('estimated' as const) : ('unknown' as const),
			costUsd,
			estimated: true,
			spendSource: Option.some('byok' as const)
		}),
		finalUsage: options.finalUsage
	}
}
