import {Effect, Filter, Option, Predicate, Schedule, Schema, Stream, String, pipe} from 'effect'

import {isDropped} from '#client/live-stream.ts'
import {ApnsToken} from '#shared/apns.ts'

// A dropped connection is tried again for a day, or until the app next comes to the front.
export function untilAnswered<A, E, R>(ask: Effect.Effect<A, E, R>) {
	return Effect.retry(ask, {
		schedule: Schedule.upTo(Schedule.min([Schedule.exponential('250 millis'), Schedule.spaced('1 minute')]), {
			duration: '1 day'
		}),
		while: isDropped
	})
}

// Registers each token iOS names while the app is in front, the newest alone; the next time it comes to the front, all of it runs again.
export function registerTokens<E, R>(
	tokens: Stream.Stream<{readonly value: unknown}>,
	register: (token: ApnsToken) => Effect.Effect<void, E, R>
) {
	return tokens.pipe(
		Stream.filterMap(
			Filter.fromPredicateOption(event =>
				pipe(
					Option.liftPredicate(event.value, Predicate.isString),
					Option.map(String.toLowerCase),
					Option.flatMap(Schema.decodeOption(ApnsToken))
				)
			)
		),
		Stream.changes,
		Stream.switchMap(token =>
			Stream.fromEffectDrain(
				Effect.ignoreCause(untilAnswered(register(token)), {log: 'Warn', message: 'The push token was not registered'})
			)
		)
	)
}
