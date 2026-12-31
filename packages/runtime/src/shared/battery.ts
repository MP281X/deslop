import {Schema} from 'effect'

import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

// Where Scope takes them.
export const BATTERY_PATH = '/api/battery'

const Time = Schema.OptionFromOptionalKey(Schema.DurationFromMillis)

// What iOS says one app cost the battery between two moments, about a day apart. It leaves out what it did not count.
export class BatteryReport extends Schema.Class<BatteryReport, {readonly brand: unique symbol}>(
	'runtime/BatteryReport'
)({
	// How long the app was at work while nobody saw it.
	background: Time,
	end: DateTimeUtcFromFiniteMillis,
	graphics: Time,
	processor: Time,
	start: DateTimeUtcFromFiniteMillis
}) {}

export class BatteryExport extends Schema.Class<BatteryExport, {readonly brand: unique symbol}>(
	'runtime/BatteryExport'
)({app: Schema.String, reports: Schema.Array(BatteryReport)}) {}
