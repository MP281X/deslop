import {Array, DateTime, Duration, Number, pipe} from 'effect'
import type {Option} from 'effect'

const HOUR = Duration.hours(1)

export type ReadingOptions = {from: DateTime.Utc; time: DateTime.Utc; value: Option.Option<number>}

// Every trace and marker maps timestamps onto the same rolling window.
export function axisPosition(at: DateTime.Utc, now: DateTime.Utc, duration = HOUR) {
	return (1 - (DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at)) / Duration.toMillis(duration)) * 100
}

export function restartPositions(restarts: readonly DateTime.Utc[], now: DateTime.Utc, duration = HOUR) {
	return pipe(
		restarts,
		Array.map(at => axisPosition(at, now, duration)),
		Array.filter(Number.between({maximum: 100, minimum: 0}))
	)
}
