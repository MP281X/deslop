import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, FiberSet, Layer, Number, Option, Ref, pipe} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'

import {signOutProblem} from '#client/sign-out.ts'
import {iphoneSession} from '#iphone/session.ts'
import {AuthError, AuthReason, SESSION_COOKIE} from '#shared/auth.ts'

const ORIGINS = {appOrigin: 'https://app.example.test', authOrigin: 'https://auth.example.test', scheme: 'app'}
const SECRET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'

it.effect(
	'A failed Keychain replacement preserves a live session and never reopens a signed-out one',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const finish = yield* FiberSet.makeRuntimePromise()
		const locked = Effect.fail(
			AuthError.make({
				cause: Option.none(),
				message: 'Keychain is locked',
				reason: AuthReason.cases.Unavailable.make({})
			})
		)
		const session = iphoneSession(
			ORIGINS,
			{
				clear: locked,
				read: pipe(reads, Ref.update(Number.increment), Effect.as(Option.some(SECRET))),
				write: () => locked
			},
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
		const ended = yield* Effect.provideService(
			session.signOut(yield* FetchHttpClient.Fetch),
			HttpClient.HttpClient,
			Context.get(context, HttpClient.HttpClient)
		)
		assert.deepStrictEqual(ended, {cleanup: Option.none(), local: 'sealed', remote: 'unconfirmed'})
		assert.deepStrictEqual(
			signOutProblem(ended),
			Option.some(
				'This iPhone stopped using the session, but could not clear it from Keychain. Auth did not confirm ending the shared session.'
			)
		)
		assert.isFalse(yield* session.hasSession)
		assert.isTrue(yield* Effect.isFailure(save))
		assert.isFalse(yield* session.hasSession)
		assert.strictEqual(yield* Ref.get(reads), 2)
	})
)
