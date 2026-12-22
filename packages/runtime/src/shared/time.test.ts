import {assert, it} from '@effect/vitest'

import {DateTime, Duration, Option, Schema} from 'effect'

import {
	DateTimeUtcFromFiniteMillis,
	DateTimeUtcFromFiniteSeconds,
	DateTimeUtcFromSeconds,
	DurationFromFiniteMillis,
	DurationFromSeconds
} from './time.ts'

it.each([
	{codec: DateTimeUtcFromFiniteMillis, decoded: 1234.125, millis: 1234.125, wire: 1234.125},
	{codec: DateTimeUtcFromFiniteSeconds, decoded: -1234.125, millis: -1234.125, wire: -1.234125},
	{codec: DateTimeUtcFromSeconds, decoded: 1000, millis: 1234, wire: 1}
])('uses the exact wire scale and rounding of each timestamp codec', example => {
	assert.strictEqual(
		Schema.encodeSync(example.codec)(DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => example.millis)),
		example.wire
	)
	assert.strictEqual(DateTime.toEpochMillis(Schema.decodeSync(example.codec)(example.wire)), example.decoded)
})

it.each([
	{codec: DurationFromFiniteMillis, wire: 1.25},
	{codec: DurationFromSeconds, wire: 0.00125}
])('round-trips durations without admitting infinity', example => {
	const duration = Schema.decodeSync(example.codec)(example.wire)
	assert.strictEqual(Duration.toMillis(duration), 1.25)
	assert.strictEqual(Schema.encodeSync(example.codec)(duration), example.wire)
	assert.isTrue(Option.isNone(Schema.decodeOption(example.codec)(Infinity)))
	assert.isTrue(Option.isNone(Schema.encodeOption(example.codec)(Duration.infinity)))
})
