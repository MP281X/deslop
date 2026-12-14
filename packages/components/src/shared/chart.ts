import {Array, DateTime, Duration, Number, Option, pipe} from 'effect'

const HOUR = Duration.hours(1)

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

// A round top for counts and usage: the first 1, 2, 3, 4, 5, 6 or 8 step that leaves a tenth of headroom.
export function roundScale(peak: number) {
	if (peak <= 0) return 1
	const power = 10 ** Math.floor(Math.log10(peak * 1.1))
	return pipe(
		[1, 2, 3, 4, 5, 6, 8, 10],
		Array.map(step => step * power),
		Array.findFirst(top => top >= peak * 1.1),
		Option.getOrElse(() => 10 * power)
	)
}

// Gridlines from zero to the top in about three round steps.
export function scaleTicks(top: number) {
	const raw = top / 3
	const power = 10 ** Math.floor(Math.log10(raw))
	const step = pipe(
		[1, 2, 5, 10],
		Array.map(found => found * power),
		Array.findFirst(found => found >= raw * 0.8),
		Option.getOrElse(() => 10 * power)
	)
	return Array.makeBy(Number.increment(Math.floor(top / step + 1e-9)), index => Number.round(index * step, 6))
}

// A capacity's scale ends at the capacity itself; round ticks stop where they would crowd it.
export function capacityTicks(capacity: number) {
	return [...Array.filter(scaleTicks(capacity), tick => tick <= capacity * 0.8), capacity]
}
