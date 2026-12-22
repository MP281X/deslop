import {
	Array,
	Struct,
	Brand,
	Cache,
	Context,
	Effect,
	Exit,
	Function,
	HashMap,
	Layer,
	Option,
	Predicate,
	Ref,
	Result,
	Schema,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {Digest} from 'effect/crypto'
import {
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

import {listenToGateway, sessionSecret, unheard, whileAdmitted} from '#server/changes.ts'
import type {Changes, Follower} from '#server/changes.ts'
import {Origins} from '#server/origins.ts'
import {
	asAuthError,
	AuthError,
	AuthReason,
	CLIENT_HEADER,
	CurrentAdmin,
	CurrentUser,
	DEVELOPER,
	failureOptions,
	IDENTIFY_PATH,
	IdentifyRequest,
	ON_BEHALF_HEADER,
	outageUnlessRefused,
	recheckUser,
	RpcAdmin,
	RpcMember,
	RpcPublic,
	User,
	UserId
} from '#shared/auth.ts'
import type {Admin, IdentifyPurpose} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {Account} from '#shared/schema.ts'

const ADMIN_ONLY = 'Only an admin may perform this action'

const admin = Brand.nominal<Admin>()

// The bodies the identify cache resolves safe keys to; bounded so long-lived servers do not keep every session request.
function rememberBody(bodies: HashMap.HashMap<string, string>, key: string, body: string) {
	const next = HashMap.set(bodies, key, body)
	return HashMap.size(next) > 4096 ? HashMap.set(HashMap.empty<string, string>(), key, body) : next
}

export const requireAdmin = Effect.fn('Auth.requireAdmin')(function* (user: User, message: string) {
	if (user.admin) return admin(user)
	return yield* AuthError.make({message, reason: AuthReason.cases.Refused.make({})})
})

// What a request carries for Gateway: the address the runtime derived, the shared browser cookie and an app's on-behalf claim.
export function identifyRequestOf(headers: Headers.Headers, purpose: IdentifyPurpose) {
	return IdentifyRequest.make({
		address: Option.fromNullishOr(headers[CLIENT_HEADER]),
		onBehalfOf: Option.flatMap(Option.fromNullishOr(headers[ON_BEHALF_HEADER]), Schema.decodeOption(UserId)),
		purpose,
		session: sessionSecret(headers)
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
		// Hears whose access changes for as long as something stays open to this caller, and asks afresh who they are.
		readonly follow: (
			headers: Headers.Headers
		) => Effect.Effect<Follower & {readonly recheck: Effect.Effect<Account, AuthError>}>
		readonly recheck: (headers: Headers.Headers) => Effect.Effect<Account, AuthError>
		readonly user: (headers: Headers.Headers) => Effect.Effect<User, AuthError>
	}
>()('@deslop/runtime/server/auth') {
	// A socket stays its person's only while Gateway keeps naming them, checked again every five minutes.
	static readonly makeContext = (
		identify: (headers: Headers.Headers, purpose: IdentifyPurpose) => Effect.Effect<Account, AuthError>,
		refresh = identify,
		changes: Changes = unheard
	) => {
		function user(headers: Headers.Headers, purpose: IdentifyPurpose, options: Tracer.SpanOptionsNoTrace = {}) {
			return Effect.suspend(() => identify(headers, purpose)).pipe(
				Effect.map(found => User.make({admin: found.admin, id: found.id, name: found.name})),
				Effect.withSpan('Auth.user', options)
			)
		}
		return pipe(
			Context.make(
				Auth,
				Auth.of({
					account: Effect.fn('Auth.account')(headers => changes.asOf(identify(headers, 'verify'))),
					follow: Effect.fn('Auth.follow')(headers =>
						Effect.map(changes.follow(headers), follower =>
							Struct.assign(follower, {recheck: follower.admit(refresh(headers, 'verify'))})
						)
					),
					recheck: Effect.fn('Auth.recheck')(headers => changes.asOf(refresh(headers, 'verify'))),
					user(headers) {
						return user(headers, 'use')
					}
				})
			),
			Context.add(
				RpcMember,
				RpcMember.of((effect, request) => {
					const asked = user(request.headers, purposeOf(request.rpc.successSchema))
					const again = user(request.headers, 'verify', {root: true})
					// A single request is let in as it begins; only what stays open hears of changes in between.
					if (!RpcSchema.isStreamSchema(request.rpc.successSchema)) {
						return Effect.flatMap(asked, found =>
							effect.pipe(Effect.provideService(CurrentUser, found), Effect.raceFirst(recheckUser(again, found)))
						)
					}
					return whileAdmitted(changes, request.headers, {again, first: asked}, found =>
						Effect.provideService(effect, CurrentUser, found)
					)
				})
			),
			Context.add(
				RpcAdmin,
				RpcAdmin.of(effect =>
					Effect.gen(function* () {
						return yield* Effect.provideService(
							effect,
							CurrentAdmin,
							yield* requireAdmin(yield* CurrentUser, ADMIN_ONLY)
						)
					})
				)
			),
			Context.add(RpcPublic, RpcPublic.of(Function.identity))
		)
	}

	// Gateway names every caller. Verification may reuse an answer; each use of a browser session is recorded.
	static readonly layer = Layer.unwrap(
		Effect.gen(function* () {
			const domain = (yield* Origins).domain
			// Without a domain there is no sign-in: every request is this trusted developer.
			if (Option.isNone(domain)) {
				return Layer.succeedContext(
					Auth.makeContext(() =>
						Effect.withSpan(Effect.succeed(Account.make(Struct.assign(DEVELOPER, {signOut: false}))), 'Auth.account')
					)
				)
			}
			const issuer = domain.value.gateway
			return Layer.provide(
				Layer.effectContext(
					Effect.gen(function* () {
						const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
						const changes = yield* listenToGateway(issuer)
						const read = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
							if (response.status === 401 || response.status === 403) {
								const message = Option.getOrElse(
									yield* Effect.option(response.text),
									Function.constant('Sign in first')
								)
								if (response.status === 403) {
									return yield* AuthError.make({message, reason: AuthReason.cases.Refused.make({})})
								}
								return yield* AuthError.make({message, reason: AuthReason.cases.SignIn.make({})})
							}
							return yield* HttpClientResponse.schemaBodyJson(Account)(
								yield* HttpClientResponse.filterStatusOk(response)
							)
						})
						function identify(body: string) {
							return fetchDecoded(
								HttpClientRequest.bodyText(
									HttpClientRequest.post(new URL(IDENTIFY_PATH, issuer).href),
									body,
									'application/json'
								),
								read,
								'10 seconds'
							).pipe(
								Effect.provideService(HttpClient.HttpClient, client),
								// Only Gateway's 401 or 403 refuses a caller.
								outageUnlessRefused('The authorization service is temporarily unavailable')
							)
						}
						// The cache receives the safe key, not the request; the bodies map resolves the key to the JSON sent to Gateway.
						const bodies = yield* Ref.make(HashMap.empty<string, string>())
						const answers = yield* Cache.makeWith(
							Effect.fnUntraced(function* (key: string) {
								const body = HashMap.get(yield* Ref.get(bodies), key)
								if (Option.isNone(body)) return yield* Effect.die('No identify request for cache key')
								return yield* identify(body.value)
							}),
							{
								capacity: 1024,
								timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('30 seconds')})
							}
						)
						function lookup(options: {readonly refresh: boolean}) {
							return Effect.fn('Auth.account')(function* (headers: Headers.Headers, purpose: IdentifyPurpose) {
								const request = identifyRequestOf(headers, purpose)
								const body = yield* Schema.encodeEffect(Schema.fromJsonString(IdentifyRequest))(request)
								if (purpose === 'use' && Option.isSome(request.session)) return yield* identify(body)
								const session = Option.getOrElse(yield* changes.sessionOf(headers), Function.constant(''))
								const key = Array.join(
									[
										// Any change forgets every reused answer.
										`${yield* changes.count}`,
										Option.getOrElse(request.address, Function.constant('')),
										Option.getOrElse(request.onBehalfOf, Function.constant('')),
										purpose,
										session
									],
									'\u0000'
								)
								const stored = yield* Ref.get(bodies)
								yield* Ref.set(bodies, rememberBody(stored, key, body))
								if (options.refresh) yield* Cache.invalidate(answers, key)
								return yield* Cache.get(answers, key)
							}, asAuthError('The request could not be read'))
						}
						return Auth.makeContext(lookup({refresh: false}), lookup({refresh: true}), changes)
					})
				),
				Digest.layerWebCrypto
			)
		})
	)
}

// A public surface may know its caller. Only an outage needs a policy decision from the app.
export function optional(caller: Effect.Effect<Account | User, AuthError>) {
	return caller.pipe(
		Effect.map(user => Option.some(User.make({admin: user.admin, id: user.id, name: user.name}))),
		Effect.catchIf(
			error => !Predicate.isTagged(error.reason, 'Unavailable'),
			() => Effect.succeedNone
		)
	)
}

export function optionalUser(auth: Auth['Service'], headers: Headers.Headers) {
	return optional(auth.user(headers))
}

// How a refused or unverifiable caller is answered: plain text with Gateway's status unless the route speaks another protocol.
export type Refusal = (error: AuthError) => HttpServerResponse.HttpServerResponse

export function refusedText(error: AuthError) {
	return HttpServerResponse.text(error.message, failureOptions(error))
}

// The one gate every member and admin surface shares: Gateway names the caller before the handler runs, and a refusal or an outage answers instead.
export const gate = Effect.fn('Auth.gate')(function* <E, R>(
	auth: Auth['Service'],
	headers: Headers.Headers,
	refused: Refusal,
	handler: (user: User) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
) {
	const user = yield* Effect.result(auth.user(headers))
	if (Result.isFailure(user)) return refused(user.failure)
	return yield* handler(user.success)
})

// Behind the member gate, a handler only an admin reaches; a member is refused as Gateway refuses.
export function asAdmin<E, R>(handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>, refused: Refusal) {
	return Effect.fnUntraced(function* (user: User) {
		const found = yield* Effect.result(requireAdmin(user, ADMIN_ONLY))
		if (Result.isFailure(found)) return refused(found.failure)
		return yield* handler.pipe(
			Effect.provideService(CurrentUser, user),
			Effect.provideService(CurrentAdmin, found.success)
		)
	})
}

export const HttpAuth = HttpRouter.middleware<{provides: CurrentUser}>()(
	Effect.map(
		Auth,
		auth => app =>
			Effect.flatMap(HttpServerRequest.HttpServerRequest, request =>
				gate(auth, request.headers, refusedText, user => Effect.provideService(app, CurrentUser, user))
			)
	)
)

// Who may call a route: anyone, a member Gateway names, or an admin among them.
export type Access = typeof Access.Type
export const Access = Schema.Literals(['admin', 'member', 'public'])

// The methods the apps serve; a route on any other is a new line here.
export type Method = typeof Method.Type
export const Method = Schema.Literals(['*', 'GET', 'OPTIONS', 'POST'])

const Declared = Symbol('@deslop/runtime/server/auth/Declared')

// A route whose access is written on its own line; `layerHttp` takes no other kind.
export type AccessRoute<E, R> = HttpRouter.Route<E, R> & {readonly [Declared]: Access}

function declared<E, R>(
	access: Access,
	method: Method,
	path: HttpRouter.PathInput,
	handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
) {
	return {...HttpRouter.route(method, path, handler), [Declared]: access}
}

const gated = Effect.fnUntraced(function* <E, R>(
	refused: Refusal,
	handler: (user: User) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
) {
	return yield* gate(yield* Auth, (yield* HttpServerRequest.HttpServerRequest).headers, refused, handler)
})

// A public handler cannot read `CurrentUser`, and a member one cannot read `CurrentAdmin`: nothing provides them, so the app does not compile.
export const route = {
	admin<E, R>(
		method: Method,
		path: HttpRouter.PathInput,
		handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
	) {
		return declared('admin', method, path, gated(refusedText, asAdmin(handler, refusedText)))
	},
	// `refused` answers in the route's own protocol, as the AI SDKs read JSON.
	member<E, R>(
		method: Method,
		path: HttpRouter.PathInput,
		handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
		options: {readonly refused?: Refusal} = {}
	) {
		return declared(
			'member',
			method,
			path,
			gated(options.refused ?? refusedText, user => Effect.provideService(handler, CurrentUser, user))
		)
	},
	public<E, R>(
		method: Method,
		path: HttpRouter.PathInput,
		handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
	) {
		return declared('public', method, path, handler)
	}
}
