import {Array, Context, Effect, Layer, Option, Predicate, Record, Result, Schema, Stream, String, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Headers, HttpBody, HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'
import {IpNetwork, NetAddress} from 'effect/net'
import {RpcSchema} from 'effect/rpc'

import {Callers, mayBeNamed} from '#server/callers.ts'
import {whileAdmitted} from '#server/changes.ts'
import {Owner, isAtHome} from '#server/owner.ts'
import {
	AuthError,
	CLIENT_HEADER,
	CONNECTION_HEADER,
	CurrentGuest,
	CurrentUser,
	GuestId,
	PORT_HEADER,
	RpcAdmin,
	RpcGuest,
	RpcUser,
	SHARE_OWNER_HEADER,
	STATED_PORT_HEADER,
	SessionId,
	WIDGET_HEADER,
	admit,
	failureOptions
} from '#shared/auth.ts'
import type {Access, Caller, IdentifyPurpose, Member, MemberAccess} from '#shared/auth.ts'

// How Caddy states the port a client connects from: one of HTTP/3 is of UDP, and says nothing of whoever holds that number in TCP.
const TCP_PORT = /^HTTP\/[12]\.\d (?<port>\d{1,5})$/u

function isLoopback(address: string) {
	return Option.exists(Result.getSuccess(NetAddress.ipFromString(address)), NetAddress.isLoopback)
}

// The proxy in front of every app runs on its machine, so only a loopback peer's X-Forwarded-For and port are read; a request without the first names no client.
export const clientAddress = HttpMiddleware.make(app =>
	Effect.flatMap(HttpServerRequest.HttpServerRequest, peer =>
		HttpMiddleware.xForwardedHeaders({trustedProxies: NetAddress.isLoopback})(
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				const address = Option.filter(request.remoteAddress, Predicate.not(isLoopback))
				const headers = pipe(
					request.headers,
					Headers.removeMany([CLIENT_HEADER, PORT_HEADER, STATED_PORT_HEADER]),
					Headers.setAll(
						Record.getSomes({
							[CLIENT_HEADER]: address,
							[PORT_HEADER]: pipe(
								Option.isSome(address) && Option.exists(peer.remoteAddress, isLoopback)
									? Option.fromUndefinedOr(request.headers[STATED_PORT_HEADER])
									: Option.none(),
								Option.flatMap(String.match(TCP_PORT)),
								// What the pattern takes first is the port.
								Option.flatMap(Array.get(1))
							)
						})
					)
				)
				return yield* Effect.provideService(
					app,
					HttpServerRequest.HttpServerRequest,
					// From here on only the headers name the caller, which no record prints.
					request.modify({headers, remoteAddress: Option.none()})
				)
			})
		)
	)
)

// Subscriptions may be opened again by the runtime without the browser doing anything.
function purposeOf(success: Schema.Constraint) {
	if (RpcSchema.isStreamSchema(success)) return 'verify'
	return 'use'
}

// A person whose own copy could not be opened reaches the admin's, where nothing is theirs.
const unopened = AuthError.make({message: 'Your data could not be opened. Nothing was changed.', reason: 'Unavailable'})

const elsewhere = AuthError.make({
	message: 'The account changed; reconnect the socket',
	readmit: Option.some(true),
	reason: 'Refused'
})

// The networks a caller is in, the narrowest first: one address of the old internet, and of the new what a home or a phone is given, as many as 64 bits name, and what a provider gives a customer at most.
export function networksOf(headers: Headers.Headers) {
	const address = headers[CLIENT_HEADER] ?? ''
	const ip = pipe(
		NetAddress.ipFromString(address),
		Result.getSuccess,
		Option.map(found => NetAddress.toCanonical(found)),
		Option.getOrUndefined
	)
	if (Predicate.isUndefined(ip)) return Array.of(address)
	if (!NetAddress.isIpv6Address(ip)) return Array.of(NetAddress.formatIp(ip))
	return Array.map([64, 48] as const, length => IpNetwork.format(IpNetwork.fromAddressUnsafe(ip, length)))
}

export class Auth extends Context.Service<
	Auth,
	{
		// Who calls, and that they may use what asks for `access`. An answer about a use is never one from before.
		readonly admit: (
			headers: Headers.Headers,
			access: MemberAccess
		) => Effect.Effect<Result.Result.Success<ReturnType<typeof admit>>, AuthError>
		// Ends once such a caller may no longer.
		readonly ended: (headers: Headers.Headers, access: MemberAccess) => Effect.Effect<void>
		// Whoever calls, guests included. Only an outage leaves it unanswered.
		readonly identify: (headers: Headers.Headers) => Effect.Effect<Caller, AuthError>
		// The same as `admit`, asked of Gateway anew, and no use.
		readonly recheck: (
			headers: Headers.Headers,
			access: MemberAccess
		) => Effect.Effect<Result.Result.Success<ReturnType<typeof admit>>, AuthError>
	}
>()('@deslop/runtime/server/auth') {
	// The checks of one copy of the app, which besides Gateway's word asks that it is the caller's own.
	// A socket stays open only while Gateway keeps naming its caller, checked again every five minutes and whenever a session ended.
	static readonly layer = Layer.effectContext(
		Effect.gen(function* () {
			const callers = yield* Callers
			const owner = yield* Owner
			const enter = Effect.fnUntraced(function* (caller: Caller, access: MemberAccess) {
				const admitted = yield* Effect.fromResult(admit(caller, access))
				if (isAtHome(owner, caller)) return admitted
				return yield* Option.isNone(owner.person) ? unopened : elsewhere
			})
			function named(headers: Headers.Headers, access: MemberAccess, purpose: IdentifyPurpose) {
				return Effect.suspend(() => callers.identify(headers, purpose)).pipe(
					Effect.tap(caller => enter(caller, access)),
					Effect.withSpan('Auth.user')
				)
			}
			// Who a caller already let in is now. Only whether that is someone else matters, and it ends what they opened: where they belong is found as they come again.
			function again(headers: Headers.Headers) {
				return Effect.withSpan(
					Effect.suspend(() => callers.identify(headers, 'verify')),
					'Auth.user',
					{root: true}
				)
			}
			function member(access: MemberAccess) {
				return (effect: Parameters<RpcUser['Service']>[0], request: Parameters<RpcUser['Service']>[1]) =>
					whileAdmitted(
						callers.hearEnded,
						{
							again: again(request.headers),
							first: named(request.headers, access, purposeOf(request.rpc.successSchema))
						},
						caller =>
							Effect.flatMap(enter(caller, access), admitted =>
								Effect.provideService(effect, CurrentUser, admitted.member)
							)
					)
			}
			return pipe(
				Context.make(
					Auth,
					Auth.of({
						admit(headers, access) {
							return Effect.flatMap(
								named(headers, access, Headers.has(headers, WIDGET_HEADER) ? 'glance' : 'use'),
								caller => enter(caller, access)
							)
						},
						ended(headers, access) {
							return Effect.catchTag(
								whileAdmitted(
									callers.hearEnded,
									{again: again(headers), first: named(headers, access, 'verify')},
									() => Effect.never
								),
								'AuthError',
								() => Effect.void
							)
						},
						identify: Effect.fn('Auth.identify')(headers => callers.identify(headers, 'verify')),
						recheck: Effect.fn('Auth.recheck')((headers, access) =>
							Effect.flatMap(callers.refresh(headers, 'verify'), caller => enter(caller, access))
						)
					})
				),
				Context.add(RpcAdmin, RpcAdmin.of(member('admin'))),
				Context.add(RpcUser, RpcUser.of(member('user'))),
				Context.add(
					RpcGuest,
					RpcGuest.of(
						Effect.fnUntraced(function* (effect, request) {
							const found = yield* callers.glimpse(request.headers)
							// The guest is the one Gateway reads from their cookie, or without one their connection's own.
							function opened(caller: Caller) {
								const guest = CurrentGuest.of({
									id: Option.getOrElse(caller.guest, () => GuestId.make(request.headers[CONNECTION_HEADER] ?? '')),
									isAdmin: caller.kind === 'admin',
									networks: networksOf(request.headers)
								})
								return Effect.provideService(effect, CurrentGuest, guest)
							}
							// Nothing a mere guest has can end, and a crowd of them is never asked about again.
							if (found.kind === 'guest' && !mayBeNamed(request.headers)) return yield* opened(found)
							return yield* whileAdmitted(
								callers.hearEnded,
								{again: callers.identify(request.headers, 'verify'), first: callers.glimpse(request.headers)},
								opened
							)
						})
					)
				)
			)
		})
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

// A queued iPhone share must name the account that made it; refuse missing or mismatched owners with 401 so neither a pre-update upload nor a tailnet fallback can file it under the admin.
export function shareOwnerRefusal(headers: Headers.Headers, user: Member) {
	if (headers[SHARE_OWNER_HEADER] === user.id) return Option.none<HttpServerResponse.HttpServerResponse>()
	return Option.some(HttpServerResponse.text('Sign in again to upload this share.', {status: 401}))
}

export const checkShareOwner = Effect.gen(function* () {
	return shareOwnerRefusal((yield* HttpServerRequest.HttpServerRequest).headers, yield* CurrentUser)
})

// The one gate every member surface shares: Gateway names the caller before the handler runs, and a refusal or an outage answers instead. An answer that stays open ends with the caller's access.
// oxlint-disable-next-line @deslop/lint/service-method-span -- Auth.user times the check; a span here would take what a handler says of its request.
export const gate = Effect.fnUntraced(function* <E, R>(
	auth: Auth['Service'],
	headers: Headers.Headers,
	asks: {readonly access: MemberAccess; readonly refused: Refusal},
	handler: (user: Member) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
) {
	const admitted = yield* Effect.result(auth.admit(headers, asks.access))
	if (Result.isFailure(admitted)) return asks.refused(admitted.failure)
	const response = yield* handler(admitted.success.member)
	if (!(response.body instanceof HttpBody.Stream)) return response
	return HttpServerResponse.setBody(
		response,
		HttpBody.stream(
			Stream.interruptWhen(response.body.stream, auth.ended(headers, asks.access)),
			response.body.contentType,
			response.body.contentLength
		)
	)
})

export function httpAuth(access: MemberAccess) {
	return HttpRouter.middleware<{provides: CurrentUser}>()(
		Effect.map(
			Auth,
			auth => app =>
				Effect.flatMap(HttpServerRequest.HttpServerRequest, request =>
					gate(auth, request.headers, {access, refused: refusedText}, user =>
						Effect.provideService(app, CurrentUser, user)
					)
				)
		)
	)
}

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

function gated(access: MemberAccess) {
	// `refused` answers in the route's own protocol, as the AI SDKs read JSON.
	return <E, R>(
		method: Method,
		path: HttpRouter.PathInput,
		handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
		options: {readonly refused?: Refusal} = {}
	) =>
		declared(
			access,
			method,
			path,
			Effect.gen(function* () {
				return yield* gate(
					yield* Auth,
					(yield* HttpServerRequest.HttpServerRequest).headers,
					{access, refused: options.refused ?? refusedText},
					user => Effect.provideService(handler, CurrentUser, user)
				)
			})
		)
}

export const route = {
	admin: gated('admin'),
	// Anyone. The handler cannot read `CurrentUser`: nothing provides it, so the app does not compile.
	guest<E, R>(
		method: Method,
		path: HttpRouter.PathInput,
		handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
	) {
		return declared('guest', method, path, handler)
	},
	user: gated('user')
}

// A route that got past the types without naming who may call it is the admin's alone.
export function orAdmin<E, R>(
	found: AccessRoute<E, R>
): HttpRouter.Route<E, Auth | HttpServerRequest.HttpServerRequest | R> {
	if (Predicate.hasProperty(found, Declared)) return found
	const bare: HttpRouter.Route<E, R> = found
	return {
		...bare,
		handler: Effect.gen(function* () {
			return yield* gate(
				yield* Auth,
				(yield* HttpServerRequest.HttpServerRequest).headers,
				{access: 'admin', refused: refusedText},
				() => bare.handler
			)
		})
	}
}
