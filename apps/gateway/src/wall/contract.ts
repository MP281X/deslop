import {Effect, Function, Option, Schema, SchemaGetter, pipe} from 'effect'

import {Range} from '@deslop/components/range'

import {useFields} from '#ai-metering/contract.ts'

// The spans the use of AI is read over.
export type UseRange = typeof UseRange.Type
export const UseRange = Range.pick(['24h', '7d', '30d'])

// Dollars per graph step, oldest first; null where no price is known.
const Costs = Schema.Array(Schema.OptionFromNullOr(Schema.Finite))

// Most sums are known. Only a flag that is true needs to travel with every app and model.
const Uncertain = pipe(
	Schema.Boolean,
	Schema.optionalKey,
	Schema.decodeTo(Schema.Boolean, {
		decode: SchemaGetter.withDefault(Effect.succeed(false)),
		encode: SchemaGetter.transformOptional(Option.filter(Function.identity<boolean>))
	})
)
const Bound = Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString)
export const windowFields = {range: UseRange, since: Bound, until: Bound}

const metered = {...useFields, calls: Schema.Int, costUncertain: Uncertain, tokensUncertain: Uncertain}

// What one app spent and counted, and with which models; calls that name none are Other.
export class AppSpend extends Schema.Class<AppSpend, {readonly brand: unique symbol}>('gateway/AppSpend')({
	...metered,
	app: Schema.String,
	costsUsd: Costs,
	models: Schema.Array(Schema.Struct({...metered, name: Schema.String}))
}) {}

export const spendFields = {...windowFields, apps: Schema.Array(AppSpend), costsUsd: Costs}
