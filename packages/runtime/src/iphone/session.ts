import type {Context, Record} from 'effect'
import {Equal, MutableRef, Number, Effect, Layer, Option, Predicate, Schema, Semaphore, String} from 'effect'

import {FetchHttpClient, Headers, HttpClientRequest} from 'effect/http'
import {Socket} from 'effect/socket'

import {readAccount} from '#client/account.ts'
import {endSession} from '#client/sign-out.ts'
import {AuthError, SESSION_COOKIE} from '#shared/auth.ts'
import {RPC_PATH} from '#shared/schema.ts'

export const Session = Schema.String.check(Schema.isPattern(/^[\w-]{43}$/u))

// Where an iPhone keeps the session and its confirmed owner, in this app's Keychain; writing none removes both.
export declare type IPhoneSessionStore = {
	readonly confirmSessionOwner: (owner: string, secret?: string) => PromiseLike<void> | void
	readonly readSession: () => PromiseLike<string | null> | string | null
	readonly writeSession: (secret?: string) => PromiseLike<void> | void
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

function failure(message: string) {
	return (cause: unknown) => AuthError.make({cause: Option.some(cause), message, reason: 'Unavailable'})
}

const signInFailure = failure('GitHub sign-in could not finish')

// The app can answer at once or on its storage queue.
const answerOf = Effect.fnUntraced(function* <A>(failed: typeof signInFailure, ask: () => A | PromiseLike<A>) {
	const answer = yield* Effect.try({catch: failed, try: ask})
	if (!Predicate.isPromiseLike(answer)) return answer
	return yield* Effect.tryPromise({catch: failed, try: () => answer})
})

export function iphoneSession(
	origins: IPhoneOrigins,
	store: IPhoneSessionStore,
	openAuthSession: OpenAuthSession,
	WebSocket: IPhoneWebSocket
) {
	const epochs = MutableRef.make(0)
	const writes = Semaphore.makeUnsafe(1)
	const storedSession = Effect.map(
		answerOf(failure('Could not read the session'), () => store.readSession()),
		Schema.decodeUnknownOption(Session)
	)
	const clear = answerOf(failure('Could not clear the session'), () => store.writeSession())

	// Local HTTP previews send no credentials, so they must not depend on access to the release Keychain.
	const currentSecret = String.startsWith(origins.appOrigin, 'https://') ? storedSession : Effect.succeedNone
	const headersOf = Option.match({
		onNone: () => Headers.empty,
		onSome: (secret: string) => Headers.fromInput({cookie: `${SESSION_COOKIE}=${secret}`})
	})
	const sessionHeaders = Effect.map(currentSecret, headersOf)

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
			return Option.some(
				Effect.andThen(
					Effect.sync(() => MutableRef.increment(epochs)),
					Semaphore.withPermit(
						writes,
						answerOf(signInFailure, () => store.writeSession(secret))
					)
				)
			)
		}),
		layerIPhoneSocket,
		readIPhoneAccount: Effect.fnUntraced(function* (fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>) {
			const epoch = MutableRef.get(epochs)
			const secret = yield* currentSecret
			const headers = headersOf(secret)
			const account = yield* readAccount(origins.appOrigin, headers).pipe(
				Effect.provideService(FetchHttpClient.Fetch, fetch),
				Effect.provideService(FetchHttpClient.RequestInit, {credentials: 'omit', redirect: 'error'})
			)
			yield* Semaphore.withPermit(
				writes,
				Effect.gen(function* () {
					if (MutableRef.get(epochs) !== epoch) return
					// Let in by the tailnet, over a session that has ended: its key must leave before the admin is admitted so the previous confirmed owner never stays active.
					if (!account.signOut && Option.isSome(secret) && Equal.equals(yield* currentSecret, secret)) {
						if (MutableRef.get(epochs) !== epoch) return
						yield* clear
					}
					// Bind the confirmed account to the exact credential Gateway just checked, unless sign-in or sign-out raced it.
					if (MutableRef.get(epochs) === epoch) {
						const confirmed = account.signOut ? Option.getOrUndefined(secret) : undefined
						yield* Effect.ignore(
							answerOf(failure('Could not record the confirmed account'), () =>
								store.confirmSessionOwner(account.id, confirmed)
							),
							{log: 'Warn', message: 'The confirmed account could not be saved for shares'}
						)
					}
				})
			)
			return account
		}),
		sessionHeaders,
		// The key leaves this iPhone first, so it opens nothing from here on even when Gateway cannot be told.
		signOut: Effect.fnUntraced(function* (
			fetch: Context.Service.Shape<typeof FetchHttpClient.Fetch>,
			clearPictures: Effect.Effect<void>
		) {
			MutableRef.increment(epochs)
			const headers = yield* Effect.result(sessionHeaders)
			// Catch pictures requested between retiring the view and removing its key. Dropping an
			// expired key on the tailnet, above, is not a departure and keeps the view's pictures.
			const unheard = (yield* Semaphore.withPermit(writes, clear).pipe(
				Effect.ensuring(clearPictures),
				Effect.tapError(error => Effect.logWarning('Could not clear the session', error)),
				Effect.isSuccess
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
