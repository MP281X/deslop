import {Deferred, Effect, Filter, Function, Option, Schedule, Schema, Stream} from 'effect'

import {observePushTokens} from '@deslop/runtime/client/push'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, isDenied} from '@deslop/runtime/shared/auth'

import {RunningActivities} from '#activities/contract.ts'
import type {FlightsError} from '#flights/contract.ts'
import {PhoneId, PushBundle} from '#push/contract.ts'
import type {Device} from '#push/contract.ts'

export class PushPhone extends Schema.Class<PushPhone, {readonly brand: unique symbol}>('trips/PushPhone')({
	bundle: PushBundle,
	phone: PhoneId
}) {}

// The phone's bundle is fixed for this mount. Only register a push-to-start token.
export function registerPhone<E, R, R2>(
	source: {
		readonly device: Effect.Effect<PushPhone, FlightsError>
		readonly starts: Stream.Stream<{readonly value: unknown}>
	},
	signedIn: Stream.Stream<Option.Option<number>, never, R2>,
	recovered: Stream.Stream<void, never, R2>,
	register: (phone: PushPhone, generation: number, kind: Device['kind'], token: ApnsToken) => Effect.Effect<void, E, R>
) {
	return signedIn.pipe(
		Stream.changes,
		Stream.switchMap(
			Option.match({
				onNone: () => Stream.empty,
				onSome: generation =>
					Stream.unwrap(
						Effect.gen(function* () {
							const refused = yield* Deferred.make<void>()
							const observe = Effect.fnUntraced(function* (phone: PushPhone, token: ApnsToken) {
								yield* Effect.tapError(register(phone, generation, 'start', token), error =>
									Schema.is(AuthError)(error) && isDenied(error) ? Deferred.succeed(refused, undefined) : Effect.void
								)
							})
							return Stream.concat(Stream.make(undefined), recovered).pipe(
								Stream.mapEffect(() => Effect.option(source.device)),
								Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
								Stream.take(1),
								Stream.flatMap(phone => observePushTokens(source.starts, recovered, token => observe(phone, token))),
								Stream.interruptWhen(Deferred.await(refused))
							)
						})
					)
			})
		)
	)
}

// Each time the app comes to the front signed in or its connection returns, the phone starts again the Live Activities the server keeps running on it and iOS dropped, after a restart or an update.
export function restoreActivities<E, R, R2>(
	signedIn: Stream.Stream<Option.Option<number>, never, R2>,
	activation: Stream.Stream<void, never, R2>,
	device: Effect.Effect<PushPhone, FlightsError>,
	running: (phone: PushPhone) => Effect.Effect<RunningActivities, E, R>,
	restart: (running: typeof RunningActivities.Encoded) => Effect.Effect<void, FlightsError>
) {
	// A restore that fails, as during a brief drop the board's reconnect may not report, is tried again for about two minutes, unless the account was refused.
	const once = Effect.ignore(
		device.pipe(
			Effect.flatMap(running),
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
	return signedIn.pipe(
		Stream.changes,
		Stream.switchMap(
			Option.match({onNone: () => Stream.empty, onSome: () => Stream.concat(Stream.make(undefined), activation)})
		),
		Stream.switchMap(() => Stream.fromEffect(once))
	)
}
