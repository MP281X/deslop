import {Boolean, Number, Schema, Struct} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AiApp, AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError, RpcMember, User, UserId} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {AiKeyId, AiProvider} from '#ai-proxy/contract.ts'
import {SpendRange, UsageRange} from '#usage/contract.ts'

export type SpendSource = typeof SpendSource.Type
export const SpendSource = Schema.Literals(['balance', 'byok', 'openai', 'free', 'go', 'go-plus'])

// What some calls spent and counted. A figure is uncertain when any call's own is estimated or missing, which `~` marks.
const useFields = {
	costUncertain: Schema.Boolean,
	costUsd: Schema.Finite,
	tokens: Schema.Finite,
	tokensUncertain: Schema.Boolean
}
export type AiUse = Schema.Struct.Type<typeof useFields>
export const UseSum = Struct.makeReducer<AiUse>({
	costUncertain: Boolean.ReducerOr,
	costUsd: Number.ReducerSum,
	tokens: Number.ReducerSum,
	tokensUncertain: Boolean.ReducerOr
})

// Every call one app made to one model on one provider over the span.
export class AiUsageRoute extends Schema.Class<AiUsageRoute, {readonly brand: unique symbol}>('gateway/AiUsageRoute')({
	...useFields,
	app: Schema.OptionFromNullOr(AiApp),
	model: Schema.OptionFromNullOr(AiModelId),
	provider: Schema.OptionFromNullOr(AiProvider)
}) {}

// What one app's calls cost in each of the range's slots, oldest first.
export class AppSpend extends Schema.Class<AppSpend, {readonly brand: unique symbol}>('gateway/AppSpend')({
	app: Schema.OptionFromNullOr(AiApp),
	slots: Schema.Array(Schema.Finite),
	// Which of them hold a call whose cost is estimated or missing.
	uncertain: Schema.Array(Schema.Int)
}) {}

// What one person's calls came to over the span.
export class PersonSpend extends Schema.Class<PersonSpend, {readonly brand: unique symbol}>('gateway/PersonSpend')({
	...useFields,
	person: UserId
}) {}

// A span's spend, by route, by app over time and, for an admin, by person: all sum the same calls, so the figure, its chart and the people always agree.
export class AiUsageWindow extends Schema.Class<AiUsageWindow, {readonly brand: unique symbol}>(
	'gateway/AiUsageWindow'
)({
	apps: Schema.Array(AppSpend),
	people: Schema.Array(PersonSpend),
	range: UsageRange,
	routes: Schema.Array(AiUsageRoute)
}) {}

export const AiMeteringRpcs = RpcGroup.make(
	// Everyone's spend for an admin and the caller's own for anyone else, unless it names a person, whose spend only they and an admin may read.
	Rpc.make('ai-metering.usage', {
		error: AuthError,
		payload: {person: Schema.OptionFromOptionalKey(UserId), range: SpendRange},
		stream: true,
		success: AiUsageWindow
	})
).middleware(RpcMember)

export type AiCallId = typeof AiCallId.Type
export const AiCallId = Schema.NonEmptyString.pipe(Schema.brand('AiCallId'))

// One person's call, attributed to the billed balance or provider key.
export class AiCall extends Model.Class<AiCall>('AiCall')({
	app: Model.FieldOption(AiApp),
	at: Schema.DateTimeUtcFromMillis,
	costKnown: Schema.BooleanFromBit,
	costUsd: Schema.Finite,
	estimated: Schema.BooleanFromBit,
	id: Model.FieldOption(AiCallId),
	keyId: Model.FieldOption(AiKeyId),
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
export class AiUsageEntry extends Schema.Class<AiUsageEntry, {readonly brand: unique symbol}>('gateway/AiUsageEntry')({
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
}) {
	// The same call with what one more event reported.
	static revise(entry: AiUsageEntry, patch: Partial<Schema.Struct.Type<typeof AiUsageEntry.fields>>) {
		return AiUsageEntry.make({...Struct.pick(entry, Struct.keys(AiUsageEntry.fields)), ...patch})
	}
}

export class Billing extends Schema.Class<Billing, {readonly brand: unique symbol}>('gateway/Billing')({
	billing_source: SpendSource,
	estimated: Schema.OptionFromOptional(Schema.Boolean)
}) {}
export class InputTokenDetails extends Schema.Class<InputTokenDetails, {readonly brand: unique symbol}>(
	'gateway/InputTokenDetails'
)({
	cache_write_tokens: Schema.OptionFromOptionalKey(Schema.Finite),
	cached_tokens: Schema.OptionFromOptionalKey(Schema.Finite)
}) {}
export class OpenAiResponse extends Schema.Class<OpenAiResponse, {readonly brand: unique symbol}>(
	'gateway/OpenAiResponse'
)({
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
}) {}
export class ProviderUsage extends Schema.Class<ProviderUsage, {readonly brand: unique symbol}>(
	'gateway/ProviderUsage'
)({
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
}) {}
