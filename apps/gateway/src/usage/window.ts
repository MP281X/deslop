import {DateTime, Duration, Effect, Option, RcMap, Stream, Tuple, pipe} from 'effect'
import type {Scope} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {liveRead} from '@deslop/runtime/shared/live-read'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {UsageRange} from './contract.ts'
import type {SpendRange} from './contract.ts'

// One bar of the spend over each span, UTC-aligned: about thirty, which a folded phone draws apart.
const BUCKETS: Record<SpendRange, Duration.Duration> = {
	'7d': Duration.hours(6),
	'24h': Duration.hours(1),
	'30d': Duration.days(1)
}

// A committed call updates the current report; without one only a bucket rollover changes which calls belong to it.
export function usageWindow<A, E, R>(
	frame: SpendRange,
	keys: Reactivity.KeysInput,
	read: (range: UsageRange) => Effect.Effect<A, E, R>
) {
	return Stream.switchMap(
		Stream.unfold(Option.none<DateTime.Utc>(), previous =>
			Effect.gen(function* () {
				if (Option.isSome(previous)) {
					yield* Effect.sleep(DateTime.distance(yield* DateTime.now, previous.value))
				}
				const now = yield* DateTime.now

				const duration = TIME_FRAME_DURATIONS[frame]
				const size = BUCKETS[frame]
				const millis = Duration.toMillis(size)
				const to = DateTime.mapEpochMillis(now, value => Math.floor(value / millis) * millis + millis)
				const range = UsageRange.make({from: DateTime.subtractDuration(to, duration), size, to})

				return Tuple.make(range, Option.some(range.to))
			})
		),
		range => pipe(Reactivity.stream(Effect.void, keys), liveRead(Effect.map(read(range), report => ({range, report}))))
	)
}

// Share only complete snapshots among current observers. A new group after disconnect starts with a new read; what `read` keeps for it is let go once nobody has watched for a while.
export const shareUsageWindows = Effect.fn('Window.shareUsageWindows')(function* <K, A, E, R>(
	read: (key: K) => Effect.Effect<Stream.Stream<A, E, R>, never, Scope.Scope>
) {
	const streams = yield* RcMap.make({
		idleTimeToLive: Duration.hours(1),
		lookup: (key: K) =>
			Effect.flatMap(read(key), windows => Stream.share(windows, {capacity: 1, replay: 1, strategy: 'sliding'}))
	})
	return (key: K) => Stream.unwrap(RcMap.get(streams, key))
})
