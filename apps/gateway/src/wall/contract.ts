import {Schema} from 'effect'

import {Range} from '@deslop/components/range'

import {useFields} from '#ai-metering/contract.ts'

// The spans the use of AI is read over.
export type UseRange = typeof UseRange.Type
export const UseRange = Range.pick(['24h', '7d', '30d'])

// Dollars per graph step, oldest first; null where no price is known.
export const Costs = Schema.Array(Schema.OptionFromNullOr(Schema.Finite))

// What one app spent and counted, and with which models; calls that name none are Other.
export class AppSpend extends Schema.Class<AppSpend, {readonly brand: unique symbol}>('gateway/AppSpend')({
	...useFields,
	app: Schema.String,
	costsUsd: Costs,
	models: Schema.Array(Schema.Struct({...useFields, name: Schema.String}))
}) {}
