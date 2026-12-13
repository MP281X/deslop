import {DateTime, Duration, Effect, Option, Schema, String} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'

import {UserId} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ConnectReturn, ConnectionOAuthState} from './contract.ts'
import type {ConnectOutcome} from './contract.ts'

import {ServerId} from '#connections/contract.ts'

export class Destination extends Schema.Class<Destination, {readonly brand: unique symbol}>('gateway/Destination')({
	id: ServerId,
	native: Schema.Boolean,
	period: TimeFrame
}) {}
// A destination sealed for its person until the flow expires.
export class ReturnTo extends Schema.Class<ReturnTo, {readonly brand: unique symbol}>('gateway/ReturnTo')({
	...Destination.fields,
	expiresAt: Schema.DateTimeUtcFromMillis,
	userId: UserId
}) {}
export type FlowCookie = typeof FlowCookie.Type
export const FlowCookie = Schema.Tuple([
	Schema.Uint8ArrayFromBase64Url.check(Schema.makeFilter(bytes => bytes.length === 32)),
	Schema.StringFromBase64Url
])
export type ReturnBody = typeof ReturnBody.Type
export const ReturnBody = Schema.fromJsonString(ReturnTo)

export const flowLifetime = Duration.minutes(10)

// The cookie holds a one-time key; the provider sees only the MAC of the return address. Neither part alone can resume it.
export const makeFlow = Effect.gen(function* () {
	const mac = yield* Mac.Mac
	const random = yield* SecureRandom.SecureRandom
	const bytes = new TextEncoder()
	return {
		seal: Effect.fnUntraced(function* (target: Destination, userId: UserId) {
			const secret = yield* random.randomBytes(32)
			const body = yield* Schema.encodeEffect(ReturnBody)(
				ReturnTo.make({
					expiresAt: DateTime.addDuration(yield* DateTime.now, flowLifetime),
					id: target.id,
					native: target.native,
					period: target.period,
					userId
				})
			)
			const tag = yield* mac.sign(yield* Mac.key(Mac.hmacSha256, secret), bytes.encode(body))
			return {
				cookie: `${Base64Url.encode(secret)}.${Base64Url.encode(bytes.encode(body))}`,
				state: ConnectionOAuthState.make(Base64Url.encode(tag))
			}
		}),
		verify: Effect.fnUntraced(
			function* (state: ConnectionOAuthState, cookie: string, userId: UserId, route: Option.Option<ServerId>) {
				const [secret, body] = yield* Schema.decodeUnknownEffect(FlowCookie)(String.split(cookie, '.'))
				if (
					!(yield* mac.verify(
						yield* Mac.key(Mac.hmacSha256, secret),
						yield* Schema.decodeEffect(Schema.Uint8ArrayFromBase64Url)(state),
						bytes.encode(body)
					))
				) {
					return Option.none<ReturnTo>()
				}
				const target = yield* Schema.decodeEffect(ReturnBody)(body)
				if (
					target.userId !== userId ||
					DateTime.isLessThanOrEqualTo(target.expiresAt, yield* DateTime.now) ||
					Option.exists(route, id => target.id !== id)
				) {
					return Option.none<ReturnTo>()
				}
				return Option.some(target)
			},
			Effect.option,
			Effect.map(Option.flatten)
		)
	}
})

export function destination(target: Schema.Struct.Type<typeof Destination.fields>, outcome: ConnectOutcome) {
	return ConnectReturn.url(ConnectReturn.make({connection: target.id, outcome, period: target.period}), {
		native: target.native
	})
}
