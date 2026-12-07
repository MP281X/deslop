import {DateTime, Duration, Schema, SchemaGetter, pipe} from 'effect'

// What a screen calls the window: "last 24 hours".
export const TIME_FRAME_LABELS: Record<TimeFrame, string> = {
	'1h': 'last hour',
	'7d': 'last 7 days',
	'10m': 'last 10 minutes',
	'24h': 'last 24 hours',
	'30d': 'last 30 days'
}

export type TimeFrame = typeof TimeFrame.Type
export const TimeFrame = Schema.Literals(['10m', '1h', '24h', '7d', '30d'])

// The labels along a chart's time axis over each range, oldest first.
export const TIME_FRAME_RULERS: Record<TimeFrame, readonly string[]> = {
	'1h': ['−60m', '−45m', '−30m', '−15m', 'now'],
	'7d': ['−7d', '−5.25d', '−3.5d', '−1.75d', 'now'],
	'10m': ['−10m', '−7.5m', '−5m', '−2.5m', 'now'],
	'24h': ['−24h', '−18h', '−12h', '−6h', 'now'],
	'30d': ['−30d', '−22.5d', '−15d', '−7.5d', 'now']
}

export const TIME_FRAME_DURATIONS: Record<TimeFrame, Duration.Duration> = {
	'1h': Duration.hours(1),
	'7d': Duration.days(7),
	'10m': Duration.minutes(10),
	'24h': Duration.days(1),
	'30d': Duration.days(30)
}

// Some upstreams and SQL REAL columns carry fractional milliseconds.
export type DateTimeUtcFromFiniteMillis = typeof DateTimeUtcFromFiniteMillis.Type
export const DateTimeUtcFromFiniteMillis = pipe(
	Schema.Finite.check(Schema.isBetween({maximum: 8.64e15, minimum: -8.64e15})),
	Schema.decodeTo(Schema.DateTimeUtc, {
		decode: SchemaGetter.transform(value => DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => value)),
		encode: SchemaGetter.transform(DateTime.toEpochMillis)
	})
)

export type DurationFromFiniteMillis = typeof DurationFromFiniteMillis.Type
export const DurationFromFiniteMillis = pipe(Schema.Finite, Schema.decodeTo(Schema.DurationFromMillis))

export type DateTimeUtcFromFiniteSeconds = typeof DateTimeUtcFromFiniteSeconds.Type
export const DateTimeUtcFromFiniteSeconds = pipe(
	Schema.Finite.check(Schema.isBetween({maximum: 8.64e12, minimum: -8.64e12})),
	Schema.decodeTo(Schema.DateTimeUtc, {
		decode: SchemaGetter.transform(seconds => DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => seconds * 1000)),
		encode: SchemaGetter.transform(at => DateTime.toEpochMillis(at) / 1000)
	})
)

export type DateTimeUtcFromSeconds = typeof DateTimeUtcFromSeconds.Type
export const DateTimeUtcFromSeconds = pipe(
	Schema.Int.check(Schema.isBetween({maximum: 8.64e12, minimum: -8.64e12})),
	Schema.decodeTo(Schema.DateTimeUtc, {
		decode: SchemaGetter.transform(value => DateTime.makeUnsafe(value * 1000)),
		encode: SchemaGetter.transform(DateTime.toEpochSeconds)
	})
)

export type DurationFromSeconds = typeof DurationFromSeconds.Type
export const DurationFromSeconds = pipe(
	Schema.Finite,
	Schema.decodeTo(Schema.Duration, {
		decode: SchemaGetter.transform(Duration.seconds),
		encode: SchemaGetter.transform(Duration.toSeconds)
	})
)
