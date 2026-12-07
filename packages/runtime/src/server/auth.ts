import {Brand, Cache, Config, Context, Effect, Exit, Function, Layer, Option, Result, Schema, pipe} from 'effect'
import type {Tracer} from 'effect'

import {
	Cookies,
	Headers,
	HttpClient,
	HttpClientRequest,
	HttpClientResponse,
	HttpMiddleware,
	HttpRouter,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'
import {NetAddress} from 'effect/net'
import {RpcSchema} from 'effect/rpc'

import {
	AuthError,
	CLIENT_HEADER,
	CurrentUser,
	CurrentAdmin,
	DEVELOPER,
	IDENTIFY_PATH,
	IdentifyRequest,
	ON_BEHALF_HEADER,
	RpcAuth,
	RpcAdmin,
	SESSION_COOKIE,
	UserId,
	asAuthError,
	failureOptions,
	outageUnlessRefused,
	recheckUser
} from '#shared/auth.ts'
import type {Admin, IdentifyPurpose, User} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

// Without a domain there is no sign-in: every request is this trusted developer.
export const localAuth = Config.map(Config.option(Config.String('AUTH_URL')), Option.isNone)

const admin = Brand.nominal<Admin>()

export const requireAdmin = Effect.fn('Auth.requireAdmin')(function* (user: User, message: string) {
	if (user.admin) return admin(user)
	return yield* AuthError.make({cause: Option.none(), error: Option.some('access_denied'), message})
})

// What a request carries for Auth: the address the runtime derived, the shared browser cookie and an app's on-behalf claim.
export function identifyRequestOf(headers: Headers.Headers, purpose: IdentifyPurpose) {
	return IdentifyRequest.make({
		address: Option.fromNullishOr(headers[CLIENT_HEADER]),
		onBehalfOf: Option.flatMap(Option.fromNullishOr(headers[ON_BEHALF_HEADER]), Schema.decodeOption(UserId)),
		purpose,
		session: Option.fromNullishOr(Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE])
	})
}

// The proxy in front of every app runs on its machine, so only a loopback peer's X-Forwarded-For is read; a request without one names no client.
export const clientAddress = HttpMiddleware.make(app =>
	HttpMiddleware.xForwardedHeaders({trustedProxies: NetAddress.isLoopback})(
		Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			const unclaimed = Headers.remove(request.headers, CLIENT_HEADER)
			const headers = pipe(
				request.remoteAddress,
				Option.filter(
					address => !Option.exists(Result.getSuccess(NetAddress.ipFromString(address)), NetAddress.isLoopback)
				),
				Option.match({onNone: () => unclaimed, onSome: address => Headers.set(unclaimed, CLIENT_HEADER, address)})
			)
			return yield* Effect.provideService(app, HttpServerRequest.HttpServerRequest, request.modify({headers}))
		})
	)
)

// Subscriptions may be opened again by the runtime without the browser doing anything.
function purposeOf(success: Schema.Constraint) {
	if (RpcSchema.isStreamSchema(success)) return 'verify'
	return 'use'
}

export class Auth extends Context.Service<
	Auth,
	{
		readonly account: (headers: Headers.Headers) => Effect.Effect<Account, AuthError>
		readonly recheck: (headers: Headers.Headers) => Effect.Effect<Account, AuthError>
		readonly user: (headers: Headers.Headers) => Effect.Effect<User, AuthError>
	}
>()('@deslop/runtime/server/auth') {
	// A socket stays its person's only while Auth keeps naming them, checked again every five minutes.
	static readonly makeContext = (
		identify: (headers: Headers.Headers, purpose: IdentifyPurpose) => Effect.Effect<Account, AuthError>,
		refresh = identify
	) => {
		function user(headers: Headers.Headers, purpose: IdentifyPurpose, options: Tracer.SpanOptionsNoTrace = {}) {
			return Effect.suspend(() => identify(headers, purpose)).pipe(
				Effect.map(found => ({admin: found.admin, id: found.id, name: found.name})),
				Effect.withSpan('Auth.user', options)
			)
		}
		return pipe(
			Context.make(
				Auth,
				Auth.of({
					account: headers => identify(headers, 'verify'),
					recheck: headers => refresh(headers, 'verify'),
					user: headers => user(headers, 'use')
				})
			),
			Context.add(
				RpcAuth,
				RpcAuth.of((effect, request) =>
					Effect.flatMap(user(request.headers, purposeOf(request.rpc.successSchema)), found =>
						effect.pipe(
							Effect.provideService(CurrentUser, found),
							Effect.raceFirst(recheckUser(user(request.headers, 'verify', {root: true}), found))
						)
					)
				)
			),
			Context.add(
				RpcAdmin,
				RpcAdmin.of((effect, request) =>
					Effect.gen(function* () {
						const caller = yield* Option.match(yield* Effect.serviceOption(CurrentUser), {
							onNone: () => user(request.headers, purposeOf(request.rpc.successSchema)),
							onSome: Effect.succeed
						})
						return yield* Effect.provideService(
							effect,
							CurrentAdmin,
							yield* requireAdmin(caller, 'Only an admin may perform this action')
						)
					})
				)
			)
		)
	}

	// Auth names every caller. Verification may reuse an answer; each use of a browser session is recorded.
	static readonly layer = Layer.unwrap(
		Effect.gen(function* () {
			if (yield* localAuth) {
				return Layer.succeedContext(
					Auth.makeContext(() => Effect.withSpan(Effect.succeed({...DEVELOPER, signOut: false}), 'Auth.account'))
				)
			}
			return Layer.effectContext(
				Effect.gen(function* () {
					const issuer = yield* Config.String('AUTH_URL')
					const client = yield* HttpClient.HttpClient
					const identify = Effect.fnUntraced(
						function* (body: string) {
							const response = yield* pipe(
								HttpClientRequest.post(new URL(IDENTIFY_PATH, issuer).href),
								HttpClientRequest.bodyText(body, 'application/json'),
								client.execute
							)
							if (response.status === 401 || response.status === 403) {
								const message = Option.getOrElse(
									yield* Effect.option(response.text),
									Function.constant('Sign in first')
								)
								if (response.status === 403) {
									return yield* AuthError.make({cause: Option.none(), error: Option.some('access_denied'), message})
								}
								return yield* AuthError.make({cause: Option.none(), error: Option.none(), message})
							}
							return yield* HttpClientResponse.schemaBodyJson(Account)(
								yield* HttpClientResponse.filterStatusOk(response)
							)
						},
						// Only Auth's 401 or 403 refuses a caller.
						outageUnlessRefused('The authorization service is temporarily unavailable')
					)
					// A refusal is asked again at once, so a sign-in shows on the next request.
					const answers = yield* Cache.makeWith(identify, {
						capacity: 1024,
						timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('30 seconds')})
					})
					function lookup(options: {readonly refresh: boolean}) {
						return Effect.fn('Auth.account')(function* (headers: Headers.Headers, purpose: IdentifyPurpose) {
							const request = identifyRequestOf(headers, purpose)
							const key = yield* Schema.encodeEffect(Schema.fromJsonString(IdentifyRequest))(request)
							if (purpose === 'use' && Option.isSome(request.session)) return yield* identify(key)
							if (options.refresh) yield* Cache.invalidate(answers, key)
							return yield* Cache.get(answers, key)
						}, asAuthError('The request could not be read'))
					}
					return Auth.makeContext(lookup({refresh: false}), lookup({refresh: true}))
				})
			)
		})
	)
}

export const HttpAuth = HttpRouter.middleware<{provides: CurrentUser}>()(
	Effect.gen(function* () {
		const auth = yield* Auth
		return app =>
			Effect.gen(function* () {
				const user = yield* Effect.result(auth.user((yield* HttpServerRequest.HttpServerRequest).headers))
				if (Result.isFailure(user)) {
					return HttpServerResponse.text(user.failure.message, failureOptions(user.failure, 401))
				}
				return yield* Effect.provideService(app, CurrentUser, user.success)
			})
	})
)
