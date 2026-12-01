import {
	Cause,
	Effect,
	Filter,
	Function,
	MutableRef,
	Option,
	Predicate,
	Schedule,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'
import type {Duration} from 'effect'

import {isDeniedCause, isDropped} from '#client/live-stream.ts'
import {ApnsToken} from '#shared/apns.ts'

function retryRegistration<E, R>(registration: Effect.Effect<void, E, R>, delay: Duration.Input, times: number) {
	return Effect.retry(registration, {schedule: Schedule.exponential(delay), times, while: isDropped})
}

// Registration is idempotent by token. Retry a dropped connection, never a refusal.
export function registerPushToken<E, R>(registration: Effect.Effect<void, E, R>) {
	return Effect.ignore(retryRegistration(registration, '2 seconds', 4), {
		log: 'Warn',
		message: 'The push token was not registered'
	})
}

// A mounted target can be checked again after foregrounding, even when it did not change.
export function observeVisibleActivityTargets<A, R, R2>(
	targets: Stream.Stream<Option.Option<A>, never, R>,
	foreground: Stream.Stream<boolean, never, R2>
) {
	return pipe(
		targets,
		Stream.zipLatestWith(Stream.rechunk(foreground, 1), (target, active) => Option.filter(target, () => active)),
		Stream.changes,
		Stream.filterMap(Filter.fromPredicateOption(Function.identity))
	)
}

type Registration = typeof Registration.Type
const Registration = Schema.Literals(['acknowledged', 'failed', 'pending', 'refused'])

function registrationFailure(cause: Cause.Cause<unknown>) {
	if (isDeniedCause(cause)) return 'refused'
	if (Option.exists(Cause.findErrorOption(cause), isDropped)) return 'pending'
	return 'failed'
}

// One lane belongs to one signed-in generation, bundle and push kind.
export function observePushTokens<Input extends {readonly value: unknown}, E, R, R2>(
	tokens: Stream.Stream<Input>,
	recovered: Stream.Stream<void, never, R2>,
	register: (token: ApnsToken, event: Input) => Effect.Effect<void, E, R>
) {
	return Stream.suspend(() => {
		const latest = MutableRef.make(0)
		const acknowledged = MutableRef.make<Option.Option<ApnsToken>>(Option.none())
		return pipe(
			tokens,
			Stream.filterMap(
				Filter.fromPredicateOption(event => {
					if (!Predicate.isString(event.value)) return Option.none()
					return Option.map(Schema.decodeOption(ApnsToken)(String.toLowerCase(event.value)), token => ({event, token}))
				})
			),
			Stream.changesWith((previous, current) => previous.token === current.token),
			Stream.map(current => ({...current, sequence: MutableRef.incrementAndGet(latest)})),
			Stream.switchMap(current => {
				if (Option.contains(MutableRef.get(acknowledged), current.token)) return Stream.empty
				const attempt: Effect.Effect<Registration, never, R> = Effect.matchCause(
					retryRegistration(
						Effect.suspend(() => register(current.token, current.event)),
						'250 millis',
						3
					),
					{onFailure: registrationFailure, onSuccess: Function.constant('acknowledged')}
				)
				return pipe(
					Stream.concat(Stream.make(undefined), recovered),
					// Keep one recovery that arrives before the current round has answered.
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.mapEffect(() => attempt),
					Stream.takeUntil(outcome => outcome !== 'pending'),
					Stream.map(outcome => ({...current, outcome}))
				)
			}),
			Stream.filter(current => MutableRef.get(latest) === current.sequence),
			Stream.takeUntil(current => current.outcome === 'refused'),
			Stream.tap(current =>
				Effect.when(
					Effect.logWarning('The push token was not registered'),
					Effect.succeed(current.outcome === 'failed')
				)
			),
			Stream.filter(current => current.outcome === 'acknowledged'),
			Stream.map(current => current.token),
			Stream.tap(token => Effect.sync(() => MutableRef.set(acknowledged, Option.some(token))))
		)
	})
}
