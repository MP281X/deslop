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
	Struct
} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'

import {isDeniedCause, isDropped} from '#client/live-stream.ts'
import {ApnsToken} from '#shared/apns.ts'

// A mounted target can be checked again after foregrounding, even when it did not change.
export function observeVisibleActivityTargets<A, R, R2>(
	targets: Stream.Stream<Option.Option<A>, never, R>,
	foreground: Stream.Stream<boolean, never, R2>
) {
	return targets.pipe(
		Stream.zipLatestWith(Stream.rechunk(foreground, 1), (target, active) => Option.filter(target, () => active)),
		Stream.changes,
		Stream.filterMap(Filter.fromPredicateOption(Function.identity))
	)
}

export type Registration = typeof Registration.Type
export const Registration = Schema.Literals(['acknowledged', 'failed', 'pending', 'refused'])

// One lane belongs to one signed-in generation, bundle and push kind.
export function observePushTokens<Input extends {readonly value: unknown}, E, R, R2>(
	tokens: Stream.Stream<Input>,
	recovered: Stream.Stream<void, never, R2>,
	register: (token: ApnsToken, event: Input) => Effect.Effect<void, E, R>
) {
	return Stream.suspend(() => {
		const latest = MutableRef.make(0)
		return tokens.pipe(
			Stream.filterMap(
				Filter.fromPredicateOption(event => {
					if (!Predicate.isString(event.value)) return Option.none()
					return Option.map(Schema.decodeOption(ApnsToken)(String.toLowerCase(event.value)), token => ({event, token}))
				})
			),
			// A different token can change the server's target before its reply arrives. Only adjacent repeats are safe to skip.
			Stream.changesWith((previous, current) => previous.token === current.token),
			Stream.map(current => ({...current, sequence: MutableRef.incrementAndGet(latest)})),
			Stream.switchMap(current => {
				const attempt: Effect.Effect<Registration, never, R> = Effect.suspend(() =>
					register(current.token, current.event)
				).pipe(
					Effect.retry({schedule: Schedule.exponential('250 millis'), times: 3, while: isDropped}),
					Effect.matchCause({
						onFailure: (cause: Cause.Cause<unknown>) => {
							if (isDeniedCause(cause)) return 'refused'
							if (Option.exists(Cause.findErrorOption(cause), isDropped)) return 'pending'
							return 'failed'
						},
						onSuccess: Function.constant('acknowledged')
					})
				)
				return Stream.concat(Stream.make(undefined), recovered).pipe(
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
			Stream.map(Struct.get('token'))
		)
	})
}

// A changed account cancels registration. A recovered live read retries only the current account's pending token.
export function observeSignedInTokens<A, E, Input extends {readonly value: unknown}, E2, R>(
	signedIn: Atom.Atom<Option.Option<number>>,
	read: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
	tokens: Stream.Stream<Input>,
	register: (token: ApnsToken, event: Input, generation: number) => Effect.Effect<void, E2, R>
) {
	const recovered = Atom.toStream(read).pipe(
		Stream.map(AsyncResult.isSuccess),
		Stream.changes,
		Stream.filter(Function.identity),
		Stream.as(undefined)
	)
	return Atom.toStream(signedIn).pipe(
		Stream.changes,
		Stream.switchMap(generation =>
			Option.isNone(generation)
				? Stream.empty
				: observePushTokens(tokens, recovered, (token, event) => register(token, event, generation.value))
		),
		Stream.drain
	)
}
