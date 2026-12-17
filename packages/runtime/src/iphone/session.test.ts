import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, FiberSet, Deferred, Fiber, Layer, Number, Option, Ref, pipe} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'

import {SignOutOutcome} from '#client/sign-out.ts'
import {iphoneSession} from '#iphone/session.ts'
import {AuthError, AuthReason, SESSION_COOKIE} from '#shared/auth.ts'

const ORIGINS = {appOrigin: 'https://app.example.test', gatewayOrigin: 'https://gateway.example.test', scheme: 'app'}
const SECRET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'

it.effect(
	'A failed Keychain replacement preserves a live session and never reopens a signed-out one',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const finish = yield* FiberSet.makeRuntimePromise()
		const locked = Effect.fail(
			AuthError.make({message: 'Keychain is locked', reason: AuthReason.cases.Unavailable.make({})})
		)
		const session = yield* iphoneSession(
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
		assert.deepStrictEqual(ended, SignOutOutcome.make({local: 'sealed', remote: 'unconfirmed'}))
		assert.deepStrictEqual(
			SignOutOutcome.problem(ended),
			Option.some(
				'This iPhone stopped using the session, but could not clear it from Keychain. Gateway did not confirm ending the shared session.'
			)
		)
		assert.isFalse(yield* session.hasSession)
		assert.isTrue(yield* Effect.isFailure(save))
		assert.isFalse(yield* session.hasSession)
		assert.strictEqual(yield* Ref.get(reads), 2)
	})
)

it.effect(
	'concurrent consumers share a Keychain read and a replacement detaches the old read',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const pending = yield* Deferred.make<void>()
		const finish = yield* FiberSet.makeRuntimePromise()
		const session = yield* iphoneSession(
			ORIGINS,
			{
				clear: Effect.void,
				read: Effect.gen(function* () {
					if ((yield* Ref.updateAndGet(reads, Number.increment)) === 1) yield* Deferred.await(pending)
					return Option.some(SECRET)
				}),
				write: () => Effect.void
			},
			(_start, callback) => finish(Effect.succeed({type: 'success' as const, url: `${callback}?session=${SECRET}`})),
			class extends WebSocket {
				constructor(url: string, protocols: readonly string[]) {
					super(url, Array.fromIterable(protocols))
				}
			}
		)
		const a = yield* Effect.forkChild(session.hasSession, {startImmediately: true})
		const b = yield* Effect.forkChild(session.hasSession, {startImmediately: true})
		assert.strictEqual(yield* Ref.get(reads), 1)
		yield* Option.getOrThrow(yield* session.acceptSignIn)
		assert.isTrue(yield* session.hasSession)
		yield* Deferred.succeed(pending, undefined)
		assert.isFalse(yield* Fiber.join(a))
		assert.isFalse(yield* Fiber.join(b))
		assert.isTrue(yield* session.hasSession)
		assert.strictEqual(yield* Ref.get(reads), 3)
	})
)
