import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, FiberSet, Layer, MutableRef, Option, String} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'

import {iphoneSession} from '#iphone/session.ts'
import {AuthError, SESSION_COOKIE} from '#shared/auth.ts'

const ORIGINS = {appOrigin: 'https://app.example.test', gatewayOrigin: 'https://gateway.example.test', scheme: 'app'}
const SECRET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'

class AppSocket extends WebSocket {
	constructor(url: string, protocols: readonly string[]) {
		super(url, Array.fromIterable(protocols))
	}
}

it.effect(
	'a Keychain that cannot be written keeps the session, and a sign-out it and Gateway both refuse never claims to have worked',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const locked = Effect.fail(AuthError.make({message: 'Keychain is locked', reason: 'Unavailable'}))
		const session = iphoneSession(
			ORIGINS,
			{clear: locked, read: Effect.succeedSome(SECRET), write: () => locked},
			(_start, callback) => finish(Effect.succeed({type: 'success' as const, url: `${callback}?session=${SECRET}`})),
			AppSocket
		)
		const save = Option.getOrThrow(yield* session.acceptSignIn)
		assert.isTrue(yield* Effect.isFailure(save))
		assert.isTrue(yield* session.hasSession)
		const context = yield* Layer.build(
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make(request => {
					assert.strictEqual(request.headers['cookie'], `${SESSION_COOKIE}=${SECRET}`)
					return Effect.succeed(
						HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.empty({status: 302})))
					)
				})
			)
		)
		const ended = Effect.provideService(
			session.signOut(yield* FetchHttpClient.Fetch),
			HttpClient.HttpClient,
			Context.get(context, HttpClient.HttpClient)
		)
		assert.instanceOf(yield* Effect.flip(ended), AuthError)
		assert.isTrue(yield* session.hasSession)
	})
)

it.effect(
	'a session Gateway passed over for the tailnet leaves the phone; one that stands, or a newer one, stays',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const newer = String.replaceAll(SECRET, 'a', 'z')
		// What the phone holds once its account was read, while a sign-in may write another session.
		const heldAfter = Effect.fnUntraced(function* (answer: {meanwhile: string; signOut: boolean}) {
			const held = MutableRef.make(Option.some(SECRET))
			const session = iphoneSession(
				ORIGINS,
				{
					clear: Effect.sync(() => MutableRef.set(held, Option.none())),
					read: Effect.sync(() => MutableRef.get(held)),
					write: () => Effect.void
				},
				() => finish(Effect.succeed({type: 'cancel' as const})),
				AppSocket
			)
			const account = {id: 'github:1', name: 'Phone', signOut: answer.signOut}
			yield* Effect.provideService(
				session.readIPhoneAccount(yield* FetchHttpClient.Fetch),
				HttpClient.HttpClient,
				HttpClient.make(request => {
					MutableRef.set(held, Option.some(answer.meanwhile))
					return Effect.succeed(
						HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe(account)))
					)
				})
			)
			return MutableRef.get(held)
		})
		assert.deepStrictEqual(
			[
				yield* heldAfter({meanwhile: SECRET, signOut: false}),
				yield* heldAfter({meanwhile: SECRET, signOut: true}),
				yield* heldAfter({meanwhile: newer, signOut: false})
			],
			[Option.none(), Option.some(SECRET), Option.some(newer)]
		)
	})
)
