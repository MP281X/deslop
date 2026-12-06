import {DateTime, Duration, Effect, Option, Stream} from 'effect'

import {Subscription} from 'effect/ui'

export function gateCutover<M>(at: Option.Option<DateTime.Utc>, wake: (now: DateTime.Utc) => M) {
	return Option.getOrUndefined(
		Option.map(at, time =>
			Subscription.make('gate-expiry', DateTime.toEpochMillis(time), () =>
				Stream.fromEffect(
					Effect.gen(function* () {
						yield* Effect.sleep(Duration.max(Duration.zero, DateTime.distance(yield* DateTime.now, time)))
						return wake(DateTime.max(time, yield* DateTime.now))
					})
				)
			)
		)
	)
}
