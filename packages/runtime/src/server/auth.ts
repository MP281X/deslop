import {
	Cache,
	Context,
	Effect,
	Exit,
	Function,
	Layer,
	Option,
	Redacted,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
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

import {hearing, listenToGateway, unheard, whileAdmitted} from '#server/changes.ts'
import type {HearEnded} from '#server/changes.ts'
import {Origins} from '#server/origins.ts'
import {Strangers} from '#server/strangers.ts'
import {
	AuthError,
	CLIENT_HEADER,
	CurrentUser,
	DEVELOPER,
	failureOptions,
	IDENTIFY_PATH,
	IdentifyRequest,
	outageUnlessRefused,
	RpcMember,
	RpcPublic,
	SESSION_COOKIE,
	SessionId,
	User,
	WIDGET_HEADER
} from '#shared/auth.ts'
import type {IdentifyPurpose} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {Account} from '#shared/schema.ts'

// What a request carries for Gateway: the address the runtime derived and the shared browser cookie.
export function identifyRequestOf(headers: Headers.Headers, purpose: IdentifyPurpose) {
	return IdentifyRequest.make({
		address: Option.fromNullishOr(headers[CLIENT_HEADER]),
		purpose,
		session: pipe(
			Option.fromNullishOr(Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE]),
			Option.filter(String.isNonEmpty),
			Option.map(Redacted.make<string>)
		)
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
			return yield* Effect.provideService(
				app,
				HttpServerRequest.HttpServerRequest,
				// From here on only the header names the caller, which no record prints for an app strangers open.
				request.modify({headers, ...((yield* Strangers) && {remoteAddress: Option.none()})})
			)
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
	// A socket stays open only while Gateway keeps naming its caller, checked again every five minutes and whenever a session ended.
	static readonly makeContext = (
		identify: (headers: Headers.Headers, purpose: IdentifyPurpose) => Effect.Effect<Account, AuthError>,
		refresh = identify,
		hearEnded: HearEnded = unheard
	) => {
		function user(headers: Headers.Headers, purpose: IdentifyPurpose, options: Tracer.SpanOptionsNoTrace = {}) {
			return Effect.suspend(() => identify(headers, purpose)).pipe(
				Effect.map(found => User.make({id: found.id, name: found.name})),
				Effect.withSpan('Auth.user', options)
			)
		}
		return pipe(
			Context.make(
				Auth,
				Auth.of({
					account: Effect.fn('Auth.account')(headers => identify(headers, 'verify')),
					recheck: Effect.fn('Auth.recheck')(headers => refresh(headers, 'verify')),
					user(headers) {
						return user(headers, Headers.has(headers, WIDGET_HEADER) ? 'glance' : 'use')
					}
				})
			),
			Context.add(
				RpcMember,
				RpcMember.of((effect, request) =>
					whileAdmitted(
						hearEnded,
						{
							again: user(request.headers, 'verify', {root: true}),
							first: user(request.headers, purposeOf(request.rpc.successSchema))
						},
						found => Effect.provideService(effect, CurrentUser, found)
					)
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
					Auth.makeContext(() => Effect.succeed(Account.make(Struct.assign(DEVELOPER, {signOut: false}))))
				)
			}
			const issuer = domain.value.gateway
			return Layer.effectContext(
				Effect.gen(function* () {
					const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
					const read = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
						if (response.status === 401 || response.status === 403) {
							const message = Option.getOrElse(yield* Effect.option(response.text), Function.constant('Sign in first'))
							return yield* AuthError.make({message, reason: response.status === 403 ? 'Refused' : 'SignIn'})
						}
						return yield* HttpClientResponse.schemaBodyJson(Account)(yield* HttpClientResponse.filterStatusOk(response))
					})
					const identify = Effect.fnUntraced(
						function* (request: IdentifyRequest) {
							return yield* fetchDecoded(
								HttpClientRequest.bodyText(
									HttpClientRequest.post(new URL(IDENTIFY_PATH, issuer).href),
									yield* Schema.encodeEffect(Schema.fromJsonString(IdentifyRequest))(request),
									'application/json'
								),
								read,
								'10 seconds'
							)
						},
						Effect.provideService(HttpClient.HttpClient, client),
						// Only Gateway's 401 or 403 refuses a caller.
						outageUnlessRefused('The authorization service is temporarily unavailable')
					)
					const answers = yield* Cache.makeWith(identify, {
						capacity: 1024,
						timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('30 seconds')})
					})
					function lookup(options: {readonly refresh: boolean}) {
						return Effect.fnUntraced(function* (headers: Headers.Headers, purpose: IdentifyPurpose) {
							const request = identifyRequestOf(headers, purpose)
							if (purpose === 'use' && Option.isSome(request.session)) return yield* identify(request)
							if (options.refresh) yield* Cache.invalidate(answers, request)
							return yield* Cache.get(answers, request)
						})
					}
					return Auth.makeContext(
						lookup({refresh: false}),
						lookup({refresh: true}),
						hearing(yield* listenToGateway(issuer, Cache.invalidateAll(answers)))
					)
				})
			)
		})
	)
}

// A public surface may know its caller. Only an outage needs a policy decision from the app.
export function optional(caller: Effect.Effect<Account | User, AuthError>) {
	return caller.pipe(
		Effect.map(user => Option.some(User.make({id: user.id, name: user.name}))),
		Effect.catchIf(
			error => error.reason !== 'Unavailable',
			() => Effect.succeedNone
		)
	)
}

// How Gateway and an app that sends pushes know a session: a hash of its secret, never the secret.
export function sessionIdOf(digest: Digest.Digest['Service'], secret: string) {
	return Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(secret)), bytes =>
		SessionId.make(Base64Url.encode(bytes))
	)
}

// How a refused or unverifiable caller is answered: plain text with Gateway's status unless the route speaks another protocol.
export type Refusal = (error: AuthError) => HttpServerResponse.HttpServerResponse

export function refusedText(error: AuthError) {
	return HttpServerResponse.text(error.message, failureOptions(error))
}

// The one gate every member surface shares: Gateway names the caller before the handler runs, and a refusal or an outage answers instead.
// oxlint-disable-next-line @deslop/lint/service-method-span -- Auth.user times the check; a span here would take what a handler says of its request.
export const gate = Effect.fnUntraced(function* <E, R>(
	auth: Auth['Service'],
	headers: Headers.Headers,
	refused: Refusal,
	handler: (user: User) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
) {
	const user = yield* Effect.result(auth.user(headers))
	if (Result.isFailure(user)) return refused(user.failure)
	return yield* handler(user.success)
})

export const HttpAuth = HttpRouter.middleware<{provides: CurrentUser}>()(
	Effect.map(
		Auth,
		auth => app =>
			Effect.flatMap(HttpServerRequest.HttpServerRequest, request =>
				gate(auth, request.headers, refusedText, user => Effect.provideService(app, CurrentUser, user))
			)
	)
)

// Who may call a route: anyone, or only the person Gateway lets in.
export type Access = typeof Access.Type
export const Access = Schema.Literals(['member', 'public'])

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

// A public handler cannot read `CurrentUser`: nothing provides it, so the app does not compile.
export const route = {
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
