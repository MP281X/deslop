import {Boolean, Effect, Number, Option, Schema, Struct, pipe} from 'effect'

import {Model} from 'effect/schema'

import {AiApp} from '@deslop/runtime/shared/ai'
import {User} from '@deslop/runtime/shared/auth'

import {AiKeyId, AiProvider} from '#ai-proxy/contract.ts'

export type AiModelId = typeof AiModelId.Type
export const AiModelId = pipe(Schema.String, Schema.brand('AiModelId'))

// A snapshot's date, as `-20251001` ends a model's id.
export const SNAPSHOT_DATE = /-\d{8}$/u

// What some calls spent and counted. A figure is uncertain when any call's own is estimated or missing, which `~` marks.
export const useFields = {
	costUncertain: Schema.Boolean.annotate({description: 'Some of the cost is estimated or missing.'}),
	costUsd: Schema.Finite,
	tokens: Schema.Finite,
	tokensUncertain: Schema.Boolean.annotate({description: 'Some of the tokens were not reported.'})
}
export type AiUse = Schema.Struct.Type<typeof useFields>
export const UseSum = Struct.makeReducer<AiUse>({
	costUncertain: Boolean.ReducerOr,
	costUsd: Number.ReducerSum,
	tokens: Number.ReducerSum,
	tokensUncertain: Boolean.ReducerOr
})

// Every call one app made to one model with one key within one hour, as SQLite sums them. A stored name that no longer reads counts as unnamed, so one broken call never hides the others or its own cost.
export class AiHour extends Schema.Class<AiHour, {readonly brand: unique symbol}>('gateway/AiHour')({
	...useFields,
	// How many hours ago, 0 the one now.
	ago: Schema.Int,
	app: Schema.OptionFromNullOr(AiApp).pipe(Schema.catchDecoding(() => Effect.succeedSome(Option.none()))),
	calls: Schema.Int,
	costUncertain: Schema.BooleanFromBit,
	keyId: Schema.OptionFromNullOr(AiKeyId),
	model: Schema.OptionFromNullOr(AiModelId),
	provider: Schema.OptionFromNullOr(AiProvider),
	tokensUncertain: Schema.BooleanFromBit
}) {}

// One call, attributed to the key it was made with.
export class AiCall extends Model.Class<AiCall>('AiCall')({
	app: Model.FieldOption(AiApp),
	at: Schema.DateTimeUtcFromMillis,
	costUncertain: Schema.BooleanFromBit,
	costUsd: Schema.Finite,
	keyId: Model.FieldOption(AiKeyId),
	model: Model.FieldOption(AiModelId),
	owner: Model.Sensitive(User.fields.id),
	provider: Model.FieldOption(AiProvider),
	tokens: Schema.Finite,
	tokensUncertain: Schema.BooleanFromBit
}) {
	static readonly table = 'ai_calls'
}
