import type {Context, Record} from 'effect'
import {
	Number,
	Array,
	Effect,
	Equal,
	Function,
	Layer,
	MutableHashSet,
	MutableRef,
	Option,
	Predicate,
	Result,
	Schema,
	String
} from 'effect'

import {FetchHttpClient, Headers, HttpClientRequest} from 'effect/http'
import {Socket} from 'effect/socket'

import {readAccount} from '#client/account.ts'
import {SignOutOutcome, askAgainUnanswered} from '#client/sign-out.ts'
import {AuthError, AuthReason, isSignOutConfirmed, SESSION_COOKIE} from '#shared/auth.ts'
import {fetchDecoded} from '#shared/fetch.ts'
import {RPC_PATH} from '#shared/schema.ts'

export type Session = typeof Session.Type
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
	return AuthError.make({
		cause: Option.some(cause),
		message: 'Could not clear the session',
		reason: AuthReason.cases.Unavailable.make({})
	})
}

// The Keychain keys of expo-secure-store's options.
export declare type SecureSessionIdentity = {accessGroup?: string; keychainService?: string}
export type SecureSessionOptions = SecureSessionIdentity & {keychainAccessible: number}

function readFailure(cause: unknown) {
	return AuthError.make({
		cause: Option.some(cause),
		message: 'Could not read the session',
		reason: AuthReason.cases.Unavailable.make({})
	})
}

function signInFailure(cause: unknown) {
	return AuthError.make({
		cause: Option.some(cause),
		message: 'GitHub sign-in could not finish',
		reason: AuthReason.cases.Unavailable.make({})
	})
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

function sessionCookie(value: Option.Option<string>) {
	return Option.match(value, {
		onNone: () => Headers.empty,
		onSome: secret => Headers.fromInput({cookie: `${SESSION_COOKIE}=${secret}`})
	})
}

export const iphoneSession = Effect.fn('Session.iphoneSession')(function* (
	origins: IPhoneOrigins,
	store: IPhoneSessionStore,
	openAuthSession: OpenAuthSession,
	WebSocket: IPhoneWebSocket
) {
	const sockets = MutableHashSet.empty<Socket.WebSocketLike>()
	const sealed = MutableRef.make(false)
	const revision = MutableRef.make(0)

	function closeSocket(socket: Socket.WebSocketLike, code: number) {
		return Effect.ignoreCause(
			Effect.sync(() => {
				if (!MutableHashSet.has(sockets, socket)) return
				MutableHashSet.remove(sockets, socket)
				socket.close(code)
			}),
			{log: 'Warn', message: 'Could not close the iPhone RPC socket'}
		)
	}

	const storedSession = Effect.map(store.read, Option.flatMap(Schema.decodeUnknownOption(Session)))
	// Only overlapping Keychain reads share a result. A credential change detaches even an unfinished read.
	const [readSession, invalidate] = yield* Effect.cachedInvalidateWithTTL(storedSession, 0)
	const activeSession = Effect.gen(function* () {
		if (MutableRef.get(sealed)) return Option.none<string>()
		const before = MutableRef.get(revision)
		const value = yield* readSession
		if (before !== MutableRef.get(revision)) return Option.none<string>()
		return value
	})
	const hasSession = Effect.map(activeSession, Option.isSome)

	// Local HTTP previews send no credentials, so they must not depend on access to the release Keychain.
	const sessionHeaders = String.startsWith(origins.appOrigin, 'https://')
		? Effect.map(activeSession, sessionCookie)
		: Effect.succeed(Headers.empty)

	const closeSockets = Effect.suspend(() =>
		// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- closeSocket logs and ignores the close failure on each socket before returning.
		Effect.forEach(Array.fromIterable(sockets), socket => closeSocket(socket, 1001), {
			concurrency: 'unbounded',
			discard: true
		})
	)

	const socketUrl = `${String.replace(origins.appOrigin, /^http/u, 'ws')}${RPC_PATH}`
	const layerIPhoneSocket = Layer.effect(
		Socket.Socket,
		Socket.fromWebSocket(
			Effect.acquireRelease(
				Effect.mapBoth(sessionHeaders, {
					onFailure: (cause: unknown) =>
						Socket.SocketError.make({reason: Socket.SocketOpenError.make({cause, kind: 'Unknown'})}),
					onSuccess: headers => {
						const socket = Equal.byReferenceUnsafe(new WebSocket(socketUrl, [], {headers}))
						MutableHashSet.add(sockets, socket)
						return socket
					}
				}),
				socket => closeSocket(socket, 1000)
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
				return yield* AuthError.make({message: refusal, reason: AuthReason.cases.Refused.make({})})
			}
			const secret = query.get('session')
			if (!Schema.is(Session)(secret)) return yield* signInFailure('Gateway did not return a session')
			return Option.some(
				Effect.uninterruptible(
					Effect.gen(function* () {
						const wasSealed = MutableRef.getAndSet(sealed, true)
						const attempt = MutableRef.incrementAndGet(revision)
						yield* invalidate
						yield* closeSockets
						const saved = yield* Effect.result(store.write(secret))
						// A failed replacement leaves the old credential intact. Never undo a later sign-out.
						if (MutableRef.get(revision) === attempt) MutableRef.set(sealed, Result.isFailure(saved) && wasSealed)
						if (Result.isFailure(saved)) return yield* saved.failure
					})
				)
			)
		}),
		hasSession,
		layerIPhoneSocket,
		readIPhoneAccount: Effect.fnUntraced(function* (fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>) {
			return yield* sessionHeaders.pipe(
				Effect.flatMap(headers => readAccount(origins.appOrigin, headers)),
				Effect.provideService(FetchHttpClient.Fetch, fetch),
				Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'})
			)
		}),
		sessionHeaders,
		signOut: (fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>) =>
			Effect.uninterruptible(
				Effect.gen(function* () {
					MutableRef.set(sealed, true)
					MutableRef.incrementAndGet(revision)
					yield* invalidate
					yield* closeSockets
					const credential = yield* Effect.result(storedSession)
					const local = yield* store.clear.pipe(
						Effect.tapError(cause => Effect.logWarning('Could not clear the session', cause)),
						Effect.match({
							onFailure: Function.constant('sealed' as const),
							onSuccess: Function.constant('ended' as const)
						})
					)
					if (Result.isFailure(credential)) {
						return SignOutOutcome.make({local, remote: 'unconfirmed'})
					}
					if (Option.isNone(credential.success)) {
						return SignOutOutcome.make({local, remote: 'not_needed'})
					}
					if (!String.startsWith(origins.gatewayOrigin, 'https://')) {
						return SignOutOutcome.make({local, remote: 'unconfirmed'})
					}

					if (
						yield* askAgainUnanswered(
							fetchDecoded(
								HttpClientRequest.post(`${origins.gatewayOrigin}/sign-out`, {
									headers: Headers.set(sessionCookie(credential.success), 'origin', origins.gatewayOrigin)
								}),
								response => Effect.succeed(isSignOutConfirmed(response.status)),
								'10 seconds'
							)
						).pipe(
							Effect.provideService(FetchHttpClient.Fetch, fetch),
							Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'manual'}),
							Effect.interruptible,
							Effect.catch(error => Effect.as(Effect.logWarning('Gateway did not confirm sign-out', error), false))
						)
					) {
						return SignOutOutcome.make({local, remote: 'confirmed'})
					}
					return SignOutOutcome.make({local, remote: 'unconfirmed'})
				})
			)
	}
})
