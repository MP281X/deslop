import {Schema} from 'effect'

import {Range} from '@deslop/components/range'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

export class UsageRange extends Schema.Class<UsageRange, {readonly brand: unique symbol}>('gateway/UsageRange')({
	from: DateTimeUtcFromFiniteMillis,
	size: DurationFromFiniteMillis,
	to: DateTimeUtcFromFiniteMillis
}) {}

// The spans the spend reads over, shortest first.
export type SpendRange = typeof SpendRange.Type
export const SpendRange = Range.pick(['24h', '7d', '30d'])

export const SPEND_RANGE: SpendRange = '30d'
