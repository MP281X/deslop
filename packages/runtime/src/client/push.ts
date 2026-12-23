import type {Cause} from 'effect'
import {Effect, Filter, Function, MutableRef, Option, Predicate, Schedule, Schema, Stream, String, Struct} from 'effect'

import {isDeniedCause, isDropped} from '#client/live-stream.ts'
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

// Registers each token iOS names while the app is in front; the next time it comes to the front, all of it runs again.
export function observePushTokens<E, R>(
	tokens: Stream.Stream<{readonly value: unknown}>,
	register: (token: ApnsToken) => Effect.Effect<void, E, R>
) {
	return Stream.suspend(() => {
		const latest = MutableRef.make(0)
		return tokens.pipe(
			Stream.filterMap(
				Filter.fromPredicateOption(event => {
					if (!Predicate.isString(event.value)) return Option.none()
					return Schema.decodeOption(ApnsToken)(String.toLowerCase(event.value))
				})
			),
			// A different token can change the server's target before its reply arrives. Only adjacent repeats are safe to skip.
			Stream.changes,
			Stream.map(token => ({sequence: MutableRef.incrementAndGet(latest), token})),
			Stream.switchMap(current =>
				Stream.fromEffect(
					Effect.suspend(() => register(current.token)).pipe(
						untilAnswered,
						Effect.matchCause({
							onFailure: (cause: Cause.Cause<unknown>) => (isDeniedCause(cause) ? 'refused' : 'failed'),
							onSuccess: Function.constant('acknowledged')
						}),
						Effect.map(outcome => ({...current, outcome}))
					)
				)
			),
			Stream.filter(current => MutableRef.get(latest) === current.sequence),
			Stream.takeUntil(current => current.outcome === 'refused'),
			Stream.tap(current =>
				Effect.when(
					Effect.logWarning('The push token was not registered'),
					Effect.succeed(current.outcome === 'failed')
				)
			),
			Stream.filter(current => current.outcome === 'acknowledged'),
			Stream.map(Struct.get('token'))
		)
	})
}
