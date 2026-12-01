import type {Context, Record} from 'effect'
import {
	Array,
	Effect,
	Equal,
	Function,
	Layer,
	MutableHashSet,
	MutableRef,
	Option,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import {FetchHttpClient, Headers, HttpClient} from 'effect/http'
import {Socket} from 'effect/socket'

import {readAccount} from '#client/account.ts'
import type {SignOutOutcome} from '#client/account.ts'
import {AuthError, SESSION_COOKIE, isSignOutConfirmed} from '#shared/auth.ts'
import {RPC_PATH} from '#shared/schema.ts'

type Session = typeof Session.Type
const Session = Schema.String.check(Schema.isPattern(/^[\w-]{43}$/u))

export type IPhoneSessionStore = {
	clear: Effect.Effect<void, AuthError>
	read: Effect.Effect<string | null, AuthError>
	write: (secret: string) => Effect.Effect<void, AuthError>
}

export type IPhoneOrigins = {appOrigin: string; authOrigin: string; scheme: string}

export type AuthSessionResult = typeof AuthSessionResult.Type
const AuthSessionResult = Schema.Union([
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
	return AuthError.make({cause, error: 'temporarily_unavailable', message: 'Could not clear the session'})
}

export type SecureSessionIdentity = {accessGroup?: string; keychainService?: string}
export type SecureSessionOptions = SecureSessionIdentity & {keychainAccessible: number}

function readFailure(cause: unknown) {
	return AuthError.make({cause, error: 'temporarily_unavailable', message: 'Could not read the session'})
}

function signInFailure(cause: unknown) {
	return AuthError.make({cause, error: 'temporarily_unavailable', message: 'GitHub sign-in could not finish'})
}

export function secureSession(
	store: {
		getItemAsync: (key: string, options: SecureSessionOptions) => PromiseLike<string | null>
		setItemAsync: (key: string, secret: string, options: SecureSessionOptions) => PromiseLike<void>
		deleteItemAsync: (key: string, options: SecureSessionOptions) => PromiseLike<void>
	},
	keychainAccessible: number,
	key = 'auth.session',
	identity?: SecureSessionIdentity
) {
	const options = {...identity, keychainAccessible}
	return {
		clear: Effect.tryPromise({catch: clearFailure, try: () => store.deleteItemAsync(key, options)}),
		read: Effect.tryPromise({catch: readFailure, try: () => store.getItemAsync(key, options)}),
		write: Effect.fnUntraced(function* (secret: string) {
			yield* Effect.tryPromise({catch: signInFailure, try: () => store.setItemAsync(key, secret, options)})
		})
	}
}

export function nativeSession(store: {readSession: () => string | null; writeSession: (secret?: string) => void}) {
	return {
		clear: Effect.try({catch: clearFailure, try: () => store.writeSession()}),
		read: Effect.try({catch: readFailure, try: store.readSession}),
		write: Effect.fnUntraced(function* (secret: string) {
			yield* Effect.try({catch: signInFailure, try: () => store.writeSession(secret)})
		})
	}
}

function socketOpenError(cause: unknown) {
	return Socket.SocketError.make({reason: Socket.SocketOpenError.make({cause, kind: 'Unknown'})})
}

function headersFor(origin: string, value: Option.Option<string>) {
	if (!String.startsWith('https://')(origin)) return Headers.empty
	return Option.match(value, {
		onNone: () => Headers.empty,
		onSome: secret => Headers.fromInput({cookie: `${SESSION_COOKIE}=${secret}`})
	})
}

export function iphoneSession(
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

	const storedSession = Effect.map(store.read, Schema.decodeUnknownOption(Session))
	const activeSession = Effect.gen(function* () {
		if (MutableRef.get(sealed)) return Option.none<string>()
		const before = MutableRef.get(revision)
		const value = yield* storedSession
		if (before !== MutableRef.get(revision)) return Option.none<string>()
		return value
	})
	const hasSession = Effect.map(activeSession, Option.isSome)

	const sessionHeaders = Effect.map(activeSession, value => headersFor(origins.appOrigin, value))

	function readIPhoneAccount(fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>) {
		return pipe(
			sessionHeaders,
			Effect.flatMap(headers => readAccount(origins.appOrigin, headers)),
			Effect.provideService(FetchHttpClient.Fetch, fetch),
			Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'})
		)
	}

	const closeSockets = Effect.suspend(() =>
		Effect.forEach(Array.fromIterable(sockets), socket => closeSocket(socket, 1001), {
			concurrency: 'unbounded',
			discard: true
		})
	)

	function signOut(fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>, confirmed = isSignOutConfirmed) {
		return Effect.uninterruptible(
			Effect.gen(function* () {
				MutableRef.set(sealed, true)
				MutableRef.incrementAndGet(revision)
				yield* closeSockets
				const credential = yield* Effect.result(storedSession)
				const local = yield* pipe(
					store.clear,
					Effect.tapError(cause => Effect.logWarning('Could not clear the session', cause)),
					Effect.match({
						onFailure: Function.constant('sealed' as const),
						onSuccess: Function.constant('ended' as const)
					})
				)
				if (Result.isFailure(credential)) return {local, remote: 'unconfirmed'} satisfies SignOutOutcome
				if (Option.isNone(credential.success)) return {local, remote: 'not_needed'} satisfies SignOutOutcome
				if (!String.startsWith('https://')(origins.authOrigin)) {
					return {local, remote: 'unconfirmed'} satisfies SignOutOutcome
				}
				const remote = yield* pipe(
					HttpClient.post(`${origins.authOrigin}/sign-out`, {
						headers: Headers.set(headersFor(origins.authOrigin, credential.success), 'origin', origins.authOrigin)
					}),
					Effect.provideService(FetchHttpClient.Fetch, fetch),
					Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'manual'}),
					Effect.timeout('10 seconds'),
					Effect.interruptible,
					Effect.map(response => confirmed(response.status)),
					Effect.catch(cause => Effect.as(Effect.logWarning('Auth did not confirm sign-out', cause), false))
				)
				if (remote) return {local, remote: 'confirmed'} satisfies SignOutOutcome
				return {local, remote: 'unconfirmed'} satisfies SignOutOutcome
			})
		)
	}

	const socketUrl = `${String.replace(/^http/u, 'ws')(origins.appOrigin)}${RPC_PATH}`
	const layerIPhoneSocket = Layer.effect(
		Socket.Socket,
		Socket.fromWebSocket(
			Effect.acquireRelease(
				Effect.mapBoth(sessionHeaders, {
					// oxlint-disable-next-line @deslop/coding-standards/recover-named-failures -- SocketError carries the original cause inside its typed reason.
					onFailure: socketOpenError,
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

	const callback = `${origins.authOrigin}/signed-in/${origins.scheme}`
	const start = `${origins.authOrigin}/sign-in?${new URLSearchParams({app: origins.scheme})}`
	// Accept the session only from Auth's own HTTPS result, never from an app deep link.
	const acceptSignIn = Effect.gen(function* () {
		if (!String.startsWith('https://')(origins.authOrigin)) return yield* signInFailure('Auth requires HTTPS')
		const result = yield* Effect.tryPromise({
			catch: signInFailure,
			try: () => openAuthSession(start, callback, {preferUniversalLinks: true})
		})
		if (result.type !== 'success') return Option.none()
		if (!String.startsWith(`${callback}?`)(result.url)) return yield* signInFailure('Unexpected Auth callback')
		const query = new URLSearchParams(String.slice(callback.length + 1)(result.url))
		const refusal = query.get('error')
		if (refusal !== null) return yield* AuthError.make({message: refusal})
		const secret = query.get('session')
		if (!Schema.is(Session)(secret)) return yield* signInFailure('Auth did not return a session')
		return Option.some(
			Effect.gen(function* () {
				MutableRef.set(sealed, true)
				MutableRef.incrementAndGet(revision)
				yield* closeSockets
				yield* store.write(secret)
				MutableRef.set(sealed, false)
			})
		)
	})

	return {acceptSignIn, hasSession, layerIPhoneSocket, readIPhoneAccount, signOut}
}
