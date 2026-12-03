import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AiApp, AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError, RpcAuth, User} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

import {AiKeyItem, AiProvider} from '#ai-proxy/contract.ts'
import {UsageRange} from '#usage/contract.ts'

export type SpendSource = typeof SpendSource.Type
export const SpendSource = Schema.Literals(['balance', 'byok', 'openai', 'free', 'go', 'go-plus'])

export type AiUsageBreakdown = typeof AiUsageBreakdown.Type
export const AiUsageBreakdown = Schema.Struct({
	costUsd: Schema.Finite,
	estimatedCalls: Schema.Finite,
	spendSource: SpendSource,
	unknownCostCalls: Schema.Finite
})

export type Month = typeof Month.Type
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/u))
export type SetBudget = typeof SetBudget.Type
export const SetBudget = Schema.Struct({
	amount: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
	month: Month,
	spendSource: SpendSource
})
export class MonthlyBudget extends Model.Class<MonthlyBudget>('MonthlyBudget')({
	...SetBudget.fields,
	owner: Model.Sensitive(User.fields.id)
}) {
	static readonly table = 'monthly_budgets'
}

export type PayerBudget = typeof PayerBudget.Type
export const PayerBudget = Schema.Struct({...AiUsageBreakdown.fields, amount: Schema.OptionFromNullOr(Schema.Finite)})

export type AiUsageBucket = typeof AiUsageBucket.Type
export const AiUsageBucket = Schema.Struct({
	...AiUsageBreakdown.fields,
	app: Schema.OptionFromNullOr(AiApp),
	at: DateTimeUtcFromFiniteMillis,
	model: Schema.OptionFromNullOr(AiModelId),
	provider: Schema.OptionFromNullOr(AiProvider),
	tokens: Schema.OptionFromNullOr(Schema.Finite),
	unknownTokenRows: Schema.Finite
})
export type AiUsageReport = typeof AiUsageReport.Type
export const AiUsageReport = Schema.Struct({
	budgets: Schema.Array(PayerBudget),
	month: Month,
	series: Schema.Array(AiUsageBucket),
	totals: Schema.Array(AiUsageBreakdown)
})

export type AiUsageWindow = typeof AiUsageWindow.Type
export const AiUsageWindow = Schema.Struct({range: UsageRange, report: AiUsageReport})

export type AiKeyUsageRequest = typeof AiKeyUsageRequest.Type
export const AiKeyUsageRequest = Schema.Struct({period: TimeFrame, provider: AiProvider})

export type AiKeyUsageWindow = typeof AiKeyUsageWindow.Type
export const AiKeyUsageWindow = Schema.Struct({
	range: UsageRange,
	report: Schema.Struct({key: Schema.OptionFromNullOr(AiKeyItem), series: Schema.Array(AiUsageBucket)})
})

export const AiMeteringRpcs = RpcGroup.make(
	Rpc.make('ai-metering.keyUsage', {
		error: AuthError,
		payload: AiKeyUsageRequest,
		stream: true,
		success: AiKeyUsageWindow
	}),
	Rpc.make('ai-metering.setBudget', {error: AuthError, payload: SetBudget}),
	Rpc.make('ai-metering.usage', {error: AuthError, payload: TimeFrame, stream: true, success: AiUsageWindow})
).middleware(RpcAuth)

// One person's call, attributed to the billed balance or provider key.
export class AiCall extends Model.Class<AiCall>('AiCall')({
	app: Model.FieldOption(AiApp),
	at: Schema.DateTimeUtcFromMillis,
	costKnown: Schema.BooleanFromBit,
	costUsd: Schema.Finite,
	estimated: Schema.BooleanFromBit,
	keyId: Model.FieldOption(Schema.NonEmptyString),
	model: Model.FieldOption(AiModelId),
	owner: Model.Sensitive(User.fields.id),
	provider: Model.FieldOption(AiProvider),
	spendSource: SpendSource,
	tokens: Model.FieldOption(Schema.Finite),
	tokensKnown: Model.FieldOption(Schema.BooleanFromBit)
}) {
	static readonly table = 'ai_calls'
}

// A call being metered: what its response reported, read as it streams.
export type AiUsageEntry = typeof AiUsageEntry.Type
export const AiUsageEntry = Schema.Struct({
	app: Schema.OptionFromOptionalKey(AiApp),
	at: DateTimeUtcFromFiniteMillis,
	cacheReadTokens: Schema.Finite,
	cacheWriteTokens: Schema.Finite,
	costSource: Schema.Literals(['provider', 'estimated', 'unknown']),
	costUsd: Schema.OptionFromOptionalKey(Schema.Finite),
	estimated: Schema.Boolean,
	inputReported: Schema.Boolean,
	inputTokens: Schema.Finite,
	model: Schema.OptionFromOptional(AiModelId),
	outputReported: Schema.Boolean,
	outputTokens: Schema.Finite,
	// Direct provider keys identify their payer; OpenCode must name one in its response.
	spendSource: Schema.OptionFromOptionalKey(SpendSource)
})

export type Billing = typeof Billing.Type
export const Billing = Schema.Struct({billing_source: SpendSource, estimated: Schema.optional(Schema.Boolean)})
export type InputTokenDetails = typeof InputTokenDetails.Type
export const InputTokenDetails = Schema.Struct({
	cache_write_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
	cached_tokens: Schema.OptionFromOptionalKey(Schema.Finite)
})
export type OpenAiResponse = typeof OpenAiResponse.Type
export const OpenAiResponse = Schema.Struct({
	model: Schema.OptionFromOptionalKey(AiModelId),
	usage: Schema.OptionFromOptionalKey(
		Schema.OptionFromNullOr(
			Schema.Struct({
				input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				input_tokens_details: Schema.OptionFromOptionalKey(InputTokenDetails),
				output_tokens: Schema.OptionFromOptionalKey(Schema.Finite)
			})
		)
	)
})
export type Usage = typeof Usage.Type
export const Usage = Schema.Struct({
	cost: Schema.OptionFromOptionalKey(Schema.Finite),
	message: Schema.OptionFromOptionalKey(
		Schema.Struct({
			model: Schema.OptionFromOptionalKey(AiModelId),
			usage: Schema.OptionFromOptionalKey(
				Schema.Struct({
					cache_creation_input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
					cache_read_input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
					cost: Schema.OptionFromOptionalKey(Schema.Finite),
					input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
					opencode: Schema.OptionFromOptionalKey(Billing),
					output_tokens: Schema.OptionFromOptionalKey(Schema.Finite)
				})
			)
		})
	),
	model: Schema.OptionFromOptionalKey(AiModelId),
	modelVersion: Schema.OptionFromOptionalKey(AiModelId),
	response: Schema.OptionFromOptionalKey(OpenAiResponse),
	// The event or object kind: Anthropic's usage is final only at `message_stop`, or on a whole `message`.
	type: Schema.OptionFromOptionalKey(Schema.String),
	usage: Schema.OptionFromOptionalKey(
		Schema.OptionFromNullOr(
			Schema.Struct({
				cache_creation_input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				cache_read_input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				completion_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				cost: Schema.OptionFromOptionalKey(Schema.Finite),
				input_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				input_tokens_details: Schema.OptionFromOptionalKey(InputTokenDetails),
				opencode: Schema.OptionFromOptionalKey(Billing),
				output_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				prompt_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
				prompt_tokens_details: Schema.OptionFromOptionalKey(InputTokenDetails)
			})
		)
	),
	usageMetadata: Schema.OptionFromOptionalKey(
		Schema.Struct({
			cachedContentTokenCount: Schema.OptionFromOptionalKey(Schema.Finite),
			candidatesTokenCount: Schema.OptionFromOptionalKey(Schema.Finite),
			cost: Schema.OptionFromOptionalKey(Schema.Finite),
			opencode: Schema.OptionFromOptionalKey(Billing),
			promptTokenCount: Schema.OptionFromOptionalKey(Schema.Finite),
			thoughtsTokenCount: Schema.OptionFromOptionalKey(Schema.Finite)
		})
	)
})
