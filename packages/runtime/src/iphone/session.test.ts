import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, FiberSet, Layer, MutableRef, Option} from 'effect'

import {Headers, FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'

import {iphoneSession} from '#iphone/session.ts'
import {AuthError, SESSION_COOKIE} from '#shared/auth.ts'

const ORIGINS = {appOrigin: 'https://app.example.test', gatewayOrigin: 'https://gateway.example.test', scheme: 'app'}
const SECRET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'

it.effect(
	'a Keychain that cannot be written keeps the session, and a sign-out it and Gateway both refuse never claims to have worked',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const session = iphoneSession(
			ORIGINS,
			{
				readSession: () => SECRET,
				writeSession: () => finish(Effect.fail(AuthError.make({message: 'Keychain is locked', reason: 'Unavailable'})))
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
		assert.isTrue(Headers.has(yield* session.sessionHeaders, 'cookie'))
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
		const cleared = MutableRef.make(false)
		const ended = Effect.provideService(
			session.signOut(
				yield* FetchHttpClient.Fetch,
				Effect.sync(() => MutableRef.set(cleared, true))
			),
			HttpClient.HttpClient,
			Context.get(context, HttpClient.HttpClient)
		)
		assert.instanceOf(yield* Effect.flip(ended), AuthError)
		assert.isTrue(MutableRef.get(cleared))
		assert.isTrue(Headers.has(yield* session.sessionHeaders, 'cookie'))
	})
)

it.effect(
	'the key of a session Gateway ended goes once the tailnet lets the iPhone in',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		for (const signOut of [true, false]) {
			const stored = MutableRef.make(SECRET)
			const session = iphoneSession(
				ORIGINS,
				{
					readSession: () => MutableRef.get(stored),
					writeSession: secret => {
						MutableRef.set(stored, secret ?? '')
					}
				},
				() => finish(Effect.succeed({type: 'cancel' as const})),
				class extends WebSocket {
					constructor(url: string, protocols: readonly string[]) {
						super(url, Array.fromIterable(protocols))
					}
				}
			)
			const account = {id: 'github:1', name: 'Owner', signOut}
			const gateway = HttpClient.make(request =>
				Effect.succeed(
					HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe(account)))
				)
			)
			const read = session.readIPhoneAccount(yield* FetchHttpClient.Fetch)
			yield* Effect.provideService(read, HttpClient.HttpClient, gateway)
			assert.strictEqual(Headers.has(yield* session.sessionHeaders, 'cookie'), signOut)
		}
	})
)
