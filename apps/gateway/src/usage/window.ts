import {DateTime, Duration, Effect, Option, RcMap, Stream, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {liveRead} from '@deslop/runtime/shared/live-read'
import {type TimeFrame, timeFrameDuration} from '@deslop/runtime/shared/time'

import type {UsageRange} from './contract.ts'

// The spacing of the UTC-aligned buckets shown on the dashboard.
const BUCKETS: Record<TimeFrame, Duration.Duration> = {
	'1h': Duration.minutes(1),
	'7d': Duration.hours(1),
	'10m': Duration.minutes(1),
	'24h': Duration.minutes(15),
	'30d': Duration.hours(12)
}

function timeFrameRange(frame: TimeFrame, now: DateTime.Utc) {
	const duration = timeFrameDuration(frame)
	const size = BUCKETS[frame]
	const millis = Duration.toMillis(size)
	const to = DateTime.mapEpochMillis(now, value => Math.floor(value / millis) * millis + millis)
	return {
		count: Duration.toMillis(duration) / millis,
		from: DateTime.subtractDuration(to, duration),
		sampledAt: now,
		size,
		to
	} satisfies UsageRange
}

function waitUntil(boundary: DateTime.Utc) {
	return Effect.flatMap(DateTime.now, now => Effect.sleep(DateTime.distance(now, boundary)))
}

// A committed call updates the current report; without one only a bucket rollover changes which calls belong to it.
export function usageWindow<A, E, R>(
	frame: TimeFrame,
	keys: Reactivity.KeysInput,
	read: (range: UsageRange) => Effect.Effect<A, E, R>
) {
	return Stream.switchMap(
		Stream.unfold(Option.none<DateTime.Utc>(), previous =>
			Effect.gen(function* () {
				yield* Option.match(previous, {onNone: () => Effect.void, onSome: waitUntil})
				const range = timeFrameRange(frame, yield* DateTime.now)
				return [range, Option.some(range.to)] as const
			})
		),
		range =>
			pipe(
				Reactivity.stream(Effect.void, keys),
				liveRead(
					Effect.gen(function* () {
						const report = yield* read(range)
						return {range: {...range, sampledAt: DateTime.min(yield* DateTime.now, range.to)}, report}
					})
				)
			)
	)
}

// Share only complete snapshots among current observers. A new group after disconnect starts with a new read.
export const shareUsageWindows = Effect.fnUntraced(function* <K, A, E, R>(read: (key: K) => Stream.Stream<A, E, R>) {
	const streams = yield* RcMap.make({
		lookup: (key: K) => Stream.share(read(key), {capacity: 1, replay: 1, strategy: 'sliding'})
	})
	return (key: K) => Stream.unwrap(RcMap.get(streams, key))
})
