import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, FiberSet, Layer, Option} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'

import {iphoneSession} from '#iphone/session.ts'
import {AuthError, SESSION_COOKIE} from '#shared/auth.ts'

const ORIGINS = {appOrigin: 'https://app.example.test', gatewayOrigin: 'https://gateway.example.test', scheme: 'app'}
const SECRET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'

it.effect(
	'a Keychain that cannot be written keeps the session, and a sign-out it and Gateway both refuse never claims to have worked',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const locked = Effect.fail(AuthError.make({message: 'Keychain is locked', reason: 'Unavailable'}))
		const session = iphoneSession(
			ORIGINS,
			{clear: locked, read: Effect.succeedSome(SECRET), write: () => locked},
			(_start, callback) => finish(Effect.succeed({type: 'success' as const, url: `${callback}?session=${SECRET}`})),
			class extends WebSocket {
				constructor(url: string, protocols: readonly string[]) {
					super(url, Array.fromIterable(protocols))
				}
			}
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
