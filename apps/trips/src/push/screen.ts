import {Effect, Option, Schedule, Schema, Stream, pipe} from 'effect'

import {AuthError, isDenied} from '@deslop/runtime/shared/auth'

import {RunningActivities} from '#activities/contract.ts'
import type {FlightsError} from '#flights/contract.ts'

// Each time the app comes to the front signed in or its connection returns, refresh missed broadcasts and restart dropped Live Activities.
export function restoreActivities<E, R, R2>(
	signedIn: Stream.Stream<Option.Option<number>, never, R2>,
	activation: Stream.Stream<void, never, R2>,
	running: Effect.Effect<RunningActivities, E, R>,
	restart: (running: typeof RunningActivities.Encoded) => Effect.Effect<void, FlightsError>
) {
	// A restore that fails, as during a brief drop the board's reconnect may not report, is tried again for about two minutes, unless the account was refused.
	const once = Effect.ignore(
		running.pipe(
			Effect.flatMap(Schema.encodeEffect(RunningActivities)),
			Effect.flatMap(restart),
			Effect.retry({
				schedule: Schedule.exponential('2 seconds'),
				times: 6,
				// A signed-out or refused account won't restore by asking again.
				while: error => !Schema.is(AuthError)(error) || !isDenied(error)
			})
		),
		{log: 'Warn', message: 'The Live Activities could not be shown again'}
	)
	// Signing out also ends a restore still being tried again.
	return signedIn.pipe(
		Stream.changes,
		Stream.switchMap(
			Option.match({
				onNone: () => Stream.empty,
				onSome: () =>
					pipe(
						Stream.make(undefined),
						Stream.concat(activation),
						Stream.switchMap(() => Stream.fromEffect(once))
					)
			})
		)
	)
}
