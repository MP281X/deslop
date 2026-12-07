import {Deferred, Effect, Filter, Function, Option, Schema, Stream} from 'effect'

import {observePushTokens} from '@deslop/runtime/client/push'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, isDenied} from '@deslop/runtime/shared/auth'

import type {FlightsError} from '#flights/contract.ts'
import {PhoneId, PushBundle} from '#push/contract.ts'
import type {Device} from '#push/contract.ts'

export type PushPhone = typeof PushPhone.Type

export const PushPhone = Schema.Struct({bundle: PushBundle, phone: PhoneId})

// The phone's bundle is fixed for this mount. Each Auth generation owns two independent token lanes.
export function registerPhone<E, R, R2>(
	source: {
		readonly alerts: Stream.Stream<{readonly value: unknown}>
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
							function registerKind(phone: PushPhone, kind: Device['kind'], token: ApnsToken) {
								return Effect.tapError(register(phone, generation, kind, token), error => {
									if (!Schema.is(AuthError)(error) || !isDenied(error)) return Effect.void
									return Deferred.succeed(refused, undefined)
								})
							}
							return Stream.concat(Stream.make(undefined), recovered).pipe(
								Stream.mapEffect(() => Effect.option(source.device)),
								Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
								Stream.take(1),
								Stream.flatMap(phone =>
									Stream.merge(
										observePushTokens(source.alerts, recovered, token => registerKind(phone, 'alert', token)),
										observePushTokens(source.starts, recovered, token => registerKind(phone, 'start', token))
									)
								),
								Stream.interruptWhen(Deferred.await(refused))
							)
						})
					)
			})
		)
	)
}
