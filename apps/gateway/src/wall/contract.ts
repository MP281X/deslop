import {Schema} from 'effect'

import {Range} from '@deslop/components/range'

// The spans the use of AI is read over.
export type UseRange = typeof UseRange.Type
export const UseRange = Range.pick(['24h', '7d', '30d'])

const amount = {
	costUncertain: Schema.Boolean.annotate({description: 'Some of the cost is estimated or missing.'}),
	costUsd: Schema.Finite,
	tokens: Schema.Finite,
	tokensUncertain: Schema.Boolean.annotate({description: 'Some of the tokens were not reported.'})
}

// What one app spent and counted, and with which models; calls that name none are Other.
export class AppSpend extends Schema.Class<AppSpend, {readonly brand: unique symbol}>('gateway/AppSpend')({
	...amount,
	app: Schema.String,
	models: Schema.Array(Schema.Struct({...amount, name: Schema.String}))
}) {}
