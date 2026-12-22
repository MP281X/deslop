import {
	Context,
	Effect,
	Equal,
	Filter,
	Function,
	Layer,
	Option,
	RcMap,
	Redacted,
	Schema,
	Stream,
	Struct,
	SubscriptionRef
} from 'effect'

import {Mac, SecureRandom} from 'effect/crypto'
import {Hex} from 'effect/encoding'
import {Cookies, Headers, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, identifyRequestOf, optional, route} from './auth.ts'
import {layerHttp} from './http.ts'
import {appName} from './package.ts'

import {IDENTITY_RECHECK, ON_BEHALF_HEADER} from '#shared/auth.ts'
import type {User} from '#shared/auth.ts'
import {GUEST_PATH} from '#shared/schema.ts'

export type GuestToken = typeof GuestToken.Type
export const GuestToken = Schema.String.check(Schema.isUUID(4))

export type GuestId = typeof GuestId.Type
export const GuestId = Schema.NonEmptyString.pipe(Schema.brand('GuestId'))

export type Guest = {readonly authAvailable: boolean; readonly id: GuestId; readonly user: Option.Option<User>}

// A host-only session cookie, also named for the app since preview ports can share a host.
// The app sees a keyed fingerprint, so even a custom client cannot pick its public alias.
export const makeGuests = Effect.fn('Guests.makeGuests')(function* (app: string) {
	const auth = yield* Auth
	const random = yield* SecureRandom.SecureRandom
	const mac = yield* Mac.Mac
	const key = yield* mac.generateKey(Mac.hmacSha256)
	const name = `__Host-deslop-${app}-guest`
	const bytes = new TextEncoder()
	function fingerprint(value: string) {
		return mac.sign(key, bytes.encode(value)).pipe(
			Effect.map(Hex.encode),
			Effect.catchTag('CryptoError', () => random.uuidV4())
		)
	}
	// Sibling tabs must see the same recheck, even when their five-minute timers differ.
	// Only equal Gateway inputs can share answers. The last socket releases the entry.
	const peers = yield* RcMap.make({lookup: (_key: string) => SubscriptionRef.make(Option.none<Guest>())})
	return {
		start: Effect.fnUntraced(function* (cookies: Readonly<Record<string, string>>) {
			const response = HttpServerResponse.empty({headers: {'cache-control': 'no-store'}, status: 204})
			if (Option.isSome(Schema.decodeUnknownOption(GuestToken)(cookies[name]))) return response
			return HttpServerResponse.setCookieUnsafe(response, name, yield* random.uuidV4(), {
				httpOnly: true,
				path: '/',
				sameSite: 'strict',
				secure: true
			})
		}),
		watch: (headers: Headers.Headers) =>
			Stream.unwrap(
				Effect.gen(function* () {
					// A browser blocking cookies can still join, with a guest for just this connection.
					const secret = yield* Option.match(
						Schema.decodeUnknownOption(GuestToken)(Cookies.parseHeader(headers['cookie'] ?? '')[name]),
						{onNone: () => random.uuidV4(), onSome: Effect.succeed}
					)
					const id = GuestId.make(yield* fingerprint(secret))
					const clean = Headers.remove(headers, ON_BEHALF_HEADER)
					const request = identifyRequestOf(clean, 'verify')
					const address = Option.getOrElse(request.address, Function.constant(''))
					const token = Option.match(request.session, {onNone: Function.constant(''), onSome: Redacted.value})
					const group = yield* fingerprint(`${id}\0${address}\0${token}`)
					const latest = yield* RcMap.get(peers, group)
					const follower = yield* Effect.acquireRelease(auth.follow(clean), Struct.get('leave'))
					// Never admit a newly opened socket on the strength of an earlier answer.
					const refresh = SubscriptionRef.updateEffect(
						latest,
						Function.constant(
							optional(follower.recheck).pipe(
								Effect.timeout('2 seconds'),
								Effect.option,
								Effect.map(answer =>
									Option.some({authAvailable: Option.isSome(answer), id, user: Option.flatten(answer)})
								)
							)
						)
					)
					yield* refresh
					// Every five minutes, and at once when Gateway says their access changed or may have.
					yield* Effect.raceFirst(follower.named, follower.connected).pipe(
						Effect.timeoutOrElse({duration: IDENTITY_RECHECK, orElse: () => Effect.void}),
						Effect.andThen(refresh),
						Effect.forever,
						Effect.forkScoped
					)
					return SubscriptionRef.changes(latest).pipe(
						Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
						Stream.changesWith((a, b) => a.authAvailable === b.authAvailable && Equal.equals(a.user, b.user))
					)
				})
			)
	}
})

export class GuestSessions extends Context.Service<
	GuestSessions,
	{readonly watch: (headers: Headers.Headers) => Stream.Stream<Guest>}
>()('@deslop/runtime/server/guests/GuestSessions') {
	static readonly layer = Layer.unwrap(
		Effect.gen(function* () {
			const guests = yield* makeGuests(yield* appName)
			return Layer.merge(
				Layer.succeed(GuestSessions, GuestSessions.of({watch: guests.watch})),
				layerHttp([
					route.public(
						'POST',
						GUEST_PATH,
						Effect.flatMap(HttpServerRequest.HttpServerRequest, request => guests.start(request.cookies))
					)
				])
			)
		})
	)
}
