import {Schema} from 'effect'

import type {TimeFrame} from '@deslop/runtime/shared/time'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

export class UsageRange extends Schema.Class<UsageRange, {readonly brand: unique symbol}>('gateway/UsageRange')({
	from: DateTimeUtcFromFiniteMillis,
	size: DurationFromFiniteMillis,
	to: DateTimeUtcFromFiniteMillis
}) {}

export const SPEND_RANGE: TimeFrame = '30d'
