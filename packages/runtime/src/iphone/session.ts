import type {Context, Record} from 'effect'
import {Number, Effect, Equal, Layer, Option, Predicate, Schema, String} from 'effect'

import {FetchHttpClient, Headers, HttpClientRequest} from 'effect/http'
import {Socket} from 'effect/socket'

import {readAccount} from '#client/account.ts'
import {endSession} from '#client/sign-out.ts'
import {AuthError, SESSION_COOKIE} from '#shared/auth.ts'
import {RPC_PATH} from '#shared/schema.ts'

export const Session = Schema.String.check(Schema.isPattern(/^[\w-]{43}$/u))

export type IPhoneSessionStore = {
	clear: Effect.Effect<void, AuthError>
	read: Effect.Effect<Option.Option<string>, AuthError>
	write: (secret: string) => Effect.Effect<void, AuthError>
}

export type IPhoneOrigins = {appOrigin: string; gatewayOrigin: string; scheme: string}

export type AuthSessionResult = typeof AuthSessionResult.Type
export const AuthSessionResult = Schema.Union([
	Schema.Struct({type: Schema.Literal('success'), url: Schema.String}),
	Schema.Struct({type: Schema.Literals(['cancel', 'dismiss', 'opened', 'locked'])})
])

export type OpenAuthSession = (
	start: string,
	callback: string,
	options: {preferUniversalLinks: boolean}
) => PromiseLike<AuthSessionResult>

export type IPhoneWebSocket = new (
	url: string,
	protocols: readonly string[],
	options: {headers: Record.ReadonlyRecord<string, string>}
) => Socket.WebSocketLike

function clearFailure(cause: unknown) {
	return AuthError.make({cause: Option.some(cause), message: 'Could not clear the session', reason: 'Unavailable'})
}

// The Keychain keys of expo-secure-store's options.
export declare type SecureSessionIdentity = {accessGroup?: string; keychainService?: string}
export type SecureSessionOptions = SecureSessionIdentity & {keychainAccessible: number}

function readFailure(cause: unknown) {
	return AuthError.make({cause: Option.some(cause), message: 'Could not read the session', reason: 'Unavailable'})
}

function signInFailure(cause: unknown) {
	return AuthError.make({cause: Option.some(cause), message: 'GitHub sign-in could not finish', reason: 'Unavailable'})
}

// expo-secure-store's functions, as its own declarations type them.
export declare type SecureStore = {
	deleteItemAsync: (key: string, options: SecureSessionOptions) => PromiseLike<void>
	getItemAsync: (key: string, options: SecureSessionOptions) => PromiseLike<string | null>
	setItemAsync: (key: string, secret: string, options: SecureSessionOptions) => PromiseLike<void>
}

export function secureSession(
	store: SecureStore,
	keychainAccessible: number,
	key = 'auth.session',
	identity: SecureSessionIdentity = {}
) {
	const options = {...identity, keychainAccessible}
	return {
		clear: Effect.tryPromise({catch: clearFailure, try: () => store.deleteItemAsync(key, options)}),
		read: Effect.map(
			Effect.tryPromise({catch: readFailure, try: () => store.getItemAsync(key, options)}),
			Option.fromNullOr
		),
		write: Effect.fnUntraced(function* (secret: string) {
			yield* Effect.tryPromise({catch: signInFailure, try: () => store.setItemAsync(key, secret, options)})
		})
	}
}

// The app's native module that holds the session, as Swift exposes it.
export declare type NativeSessionStore = {readSession: () => string | null; writeSession: (secret?: string) => void}

export function nativeSession(store: NativeSessionStore) {
	return {
		clear: Effect.try({catch: clearFailure, try: () => store.writeSession()}),
		read: Effect.try({catch: readFailure, try: () => Option.fromNullOr(store.readSession())}),
		write: Effect.fnUntraced(function* (secret: string) {
			yield* Effect.try({catch: signInFailure, try: () => store.writeSession(secret)})
		})
	}
}

export function iphoneSession(
	origins: IPhoneOrigins,
	store: IPhoneSessionStore,
	openAuthSession: OpenAuthSession,
	WebSocket: IPhoneWebSocket
) {
	const storedSession = Effect.map(store.read, Option.flatMap(Schema.decodeUnknownOption(Session)))
	const hasSession = Effect.map(storedSession, Option.isSome)

	// Local HTTP previews send no credentials, so they must not depend on access to the release Keychain.
	const sessionHeaders = String.startsWith(origins.appOrigin, 'https://')
		? Effect.map(
				storedSession,
				Option.match({
					onNone: () => Headers.empty,
					onSome: secret => Headers.fromInput({cookie: `${SESSION_COOKIE}=${secret}`})
				})
			)
		: Effect.succeed(Headers.empty)

	const socketUrl = `${String.replace(origins.appOrigin, /^http/u, 'ws')}${RPC_PATH}`
	const layerIPhoneSocket = Layer.effect(
		Socket.Socket,
		Socket.fromWebSocket(
			Effect.acquireRelease(
				Effect.mapBoth(sessionHeaders, {
					onFailure: (cause: unknown) =>
						Socket.SocketError.make({reason: Socket.SocketOpenError.make({cause, kind: 'Unknown'})}),
					onSuccess: headers => new WebSocket(socketUrl, [], {headers})
				}),
				socket => Effect.sync(() => socket.close(1000))
			)
		)
	)

	const callback = `${origins.gatewayOrigin}/signed-in/${origins.scheme}`
	const start = `${origins.gatewayOrigin}/sign-in?${new URLSearchParams({app: origins.scheme})}`

	return {
		// Accept the session only from Gateway's own HTTPS result, never from an app deep link.
		acceptSignIn: Effect.gen(function* () {
			if (!String.startsWith(origins.gatewayOrigin, 'https://')) return yield* signInFailure('Gateway requires HTTPS')
			const result = yield* Effect.tryPromise({
				catch: signInFailure,
				try: () => openAuthSession(start, callback, {preferUniversalLinks: true})
			})
			if (result.type !== 'success') return Option.none()
			if (!String.startsWith(result.url, `${callback}?`)) return yield* signInFailure('Unexpected Gateway callback')
			const query = new URLSearchParams(String.slice(result.url, Number.increment(callback.length)))
			const refusal = query.get('error')
			if (Predicate.isNotNull(refusal)) {
				return yield* AuthError.make({message: refusal, reason: 'Refused'})
			}
			const secret = query.get('session')
			if (!Schema.is(Session)(secret)) return yield* signInFailure('Gateway did not return a session')
			return Option.some(store.write(secret))
		}),
		hasSession,
		layerIPhoneSocket,
		readIPhoneAccount: Effect.fnUntraced(function* (fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>) {
			const sent = yield* sessionHeaders
			const account = yield* readAccount(origins.appOrigin, sent).pipe(
				Effect.provideService(FetchHttpClient.Fetch, fetch),
				Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'})
			)
			// Gateway takes a session that stands before the tailnet, so one it passed over has ended. It leaves the phone, unless a sign-in put another in its place meanwhile.
			if (!account.signOut && Headers.has(sent, 'cookie') && Equal.equals(sent, yield* sessionHeaders)) {
				yield* Effect.ignore(store.clear, {log: 'Warn', message: 'Could not clear the session'})
			}
			return account
		}),
		sessionHeaders,
		// The key leaves this iPhone first, so it opens nothing from here on even when Gateway cannot be told.
		signOut: Effect.fnUntraced(function* (fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>) {
			const headers = yield* Effect.result(sessionHeaders)
			const unheard = (yield* Effect.isSuccess(
				Effect.tapError(store.clear, error => Effect.logWarning('Could not clear the session', error))
			))
				? 'Signed out on this iPhone, but Gateway did not hear it. Sign this iPhone out in Gateway too.'
				: 'Could not sign out: this iPhone kept its session and Gateway did not hear it.'
			yield* Effect.fromResult(headers).pipe(
				Effect.mapError(cause => AuthError.make({cause: Option.some(cause), message: unheard, reason: 'Unavailable'})),
				Effect.flatMap(found =>
					endSession(
						HttpClientRequest.post(`${origins.gatewayOrigin}/sign-out`, {
							headers: Headers.set(found, 'origin', origins.gatewayOrigin)
						}),
						unheard
					)
				),
				Effect.provideService(FetchHttpClient.Fetch, fetch),
				Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'manual'})
			)
		}, Effect.uninterruptible)
	}
}
