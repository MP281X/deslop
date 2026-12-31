import {DateTime, Duration, Schema, SchemaGetter, pipe} from 'effect'

// Some upstreams and SQL REAL columns carry fractional milliseconds. Date's range is in milliseconds too.
function finiteTimestamp(millis: number) {
	const limit = 8.64e15 / millis
	return pipe(
		Schema.Finite.check(Schema.isBetween({maximum: limit, minimum: -limit})),
		Schema.decodeTo(Schema.DateTimeUtc, {
			decode: SchemaGetter.transform(value => DateTime.mapEpochMillis(DateTime.makeUnsafe(0), () => value * millis)),
			encode: SchemaGetter.transform(at => DateTime.toEpochMillis(at) / millis)
		})
	)
}

export type DateTimeUtcFromFiniteMillis = typeof DateTimeUtcFromFiniteMillis.Type
export const DateTimeUtcFromFiniteMillis = finiteTimestamp(1)
export const DateTimeUtcFromFiniteSeconds = finiteTimestamp(1000)
export const DurationFromFiniteMillis = pipe(Schema.Finite, Schema.decodeTo(Schema.DurationFromMillis))

export const DateTimeUtcFromSeconds = pipe(
	Schema.Int.check(Schema.isBetween({maximum: 8.64e12, minimum: -8.64e12})),
	Schema.decodeTo(Schema.DateTimeUtc, {
		decode: SchemaGetter.transform(value => DateTime.makeUnsafe(value * 1000)),
		encode: SchemaGetter.transform(DateTime.toEpochSeconds)
	})
)

export const DurationFromSeconds = pipe(
	Schema.Finite,
	Schema.decodeTo(Schema.Duration, {
		decode: SchemaGetter.transform(Duration.seconds),
		encode: SchemaGetter.transform(Duration.toSeconds)
	})
)
