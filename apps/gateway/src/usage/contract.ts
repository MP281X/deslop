import {Schema} from 'effect'

import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

export class UsageRange extends Schema.Class<UsageRange, {readonly brand: unique symbol}>('gateway/UsageRange')({
	from: DateTimeUtcFromFiniteMillis,
	size: DurationFromFiniteMillis,
	to: DateTimeUtcFromFiniteMillis
}) {}
