import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, Layer, Ref, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The HTTP client is a memory stand-in and never sends requests.
import {FetchHttpClient, HttpClient, HttpClientResponse} from 'effect/http'

import {signOutProblem} from '#client/account.ts'
import {iphoneSession} from '#iphone/session.ts'
import {AuthError, SESSION_COOKIE} from '#shared/auth.ts'

const ORIGINS = {appOrigin: 'https://app.example.test', authOrigin: 'https://auth.example.test', scheme: 'app'}
const SECRET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'

it.effect(
	'Keychain failure seals the credential even when Auth did not confirm the remote end',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const session = iphoneSession(
			ORIGINS,
			{
				clear: Effect.fail(AuthError.make({error: 'temporarily_unavailable', message: 'Keychain is locked'})),
				read: pipe(
					reads,
					Ref.update(count => count + 1),
					Effect.as(SECRET)
				),
				write: () => Effect.void
			},
			() => assert.fail('Sign-out must not start a sign-in'),
			class extends WebSocket {
				constructor(url: string, protocols: readonly string[]) {
					super(url, Array.fromIterable(protocols))
				}
			}
		)
		assert.isTrue(yield* session.hasSession)
		const context = yield* Layer.build(
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make(request => {
					assert.strictEqual(request.headers['cookie'], `${SESSION_COOKIE}=${SECRET}`)
					return Effect.succeed(
						// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- Only the canned status is consumed.
						HttpClientResponse.fromWeb(request, new Response(undefined, {status: 302}))
					)
				})
			)
		)
		const ended = yield* Effect.provideService(
			session.signOut(yield* FetchHttpClient.Fetch),
			HttpClient.HttpClient,
			Context.get(context, HttpClient.HttpClient)
		)
		assert.deepStrictEqual(ended, {local: 'sealed', remote: 'unconfirmed'})
		assert.strictEqual(
			signOutProblem(ended),
			'This iPhone stopped using the session, but could not clear it from Keychain. Auth did not confirm ending the shared session.'
		)
		assert.isFalse(yield* session.hasSession)
		assert.strictEqual(yield* Ref.get(reads), 2)
	})
)
