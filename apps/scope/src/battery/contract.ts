import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

// What one app cost the battery in one day, counted from 1970.
export class BatteryDay extends Model.Class<BatteryDay>('BatteryDay')({
	app: Schema.String,
	background: Model.FieldOption(DurationFromFiniteMillis),
	day: Schema.Int,
	graphics: Model.FieldOption(DurationFromFiniteMillis),
	processor: Model.FieldOption(DurationFromFiniteMillis)
}) {
	static readonly table = 'battery'
}
