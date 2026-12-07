import {DateTime, Duration, Effect, Option, Schema, String} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'

import {UserId} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ConnectionOAuthState, connectReturnUrl} from './contract.ts'
import type {ConnectOutcome} from './contract.ts'

import {ServerId} from '#connections/contract.ts'

export type Destination = typeof Destination.Type
const Destination = Schema.Struct({id: ServerId, native: Schema.Boolean, period: TimeFrame})
export type ReturnTo = typeof ReturnTo.Type
const ReturnTo = Schema.Struct({...Destination.fields, expiresAt: Schema.DateTimeUtcFromMillis, userId: UserId})
type FlowCookie = typeof FlowCookie.Type
const FlowCookie = Schema.Tuple([
	Schema.Uint8ArrayFromBase64Url.check(Schema.makeFilter(bytes => bytes.length === 32)),
	Schema.StringFromBase64Url
])
type ReturnBody = typeof ReturnBody.Type
const ReturnBody = Schema.fromJsonString(ReturnTo)

export const flowLifetime = Duration.minutes(10)

// The cookie holds a one-time key; the provider sees only the MAC of the return address. Neither part alone can resume it.
export const makeFlow = Effect.gen(function* () {
	const mac = yield* Mac.Mac
	const random = yield* SecureRandom.SecureRandom
	const bytes = new TextEncoder()
	return {
		seal: Effect.fnUntraced(function* (target: Omit<ReturnTo, 'expiresAt'>) {
			const secret = yield* random.randomBytes(32)
			const body = yield* Schema.encodeEffect(ReturnBody)({
				...target,
				expiresAt: DateTime.addDuration(yield* DateTime.now, flowLifetime)
			})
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

export function destination(target: Destination, outcome: ConnectOutcome) {
	return connectReturnUrl({connection: target.id, outcome, period: target.period}, {native: target.native})
}
