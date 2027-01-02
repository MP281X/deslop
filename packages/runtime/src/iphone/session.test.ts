import {assert, it} from '@effect/vitest'

import {Array, Context, Deferred, Effect, Fiber, FiberSet, Function, Layer, MutableRef, Option} from 'effect'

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
				confirmSessionOwner: Function.constVoid,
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
			const confirmed = MutableRef.make<readonly [string, Option.Option<string>][]>([])
			const session = iphoneSession(
				ORIGINS,
				{
					confirmSessionOwner: (owner, secret) => {
						MutableRef.set(confirmed, [...MutableRef.get(confirmed), [owner, Option.fromUndefinedOr(secret)]])
					},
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
			assert.deepStrictEqual(MutableRef.get(confirmed), [['github:1', signOut ? Option.some(SECRET) : Option.none()]])
		}
	})
)

it.effect(
	'a late account answer after sign-out never confirms the old owner',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const stored = MutableRef.make(SECRET)
		const confirmed = MutableRef.make<readonly [string, Option.Option<string>][]>([])
		const reply = yield* Deferred.make<void>()
		const session = iphoneSession(
			ORIGINS,
			{
				confirmSessionOwner: (owner, secret) => {
					MutableRef.set(confirmed, [...MutableRef.get(confirmed), [owner, Option.fromUndefinedOr(secret)]])
				},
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
		const gateway = HttpClient.make(request =>
			request.method === 'POST'
				? Effect.succeed(
						HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.empty({status: 303})))
					)
				: Effect.as(
						Deferred.await(reply),
						HttpClientResponse.fromWeb(
							request,
							HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({id: 'github:1', name: 'Owner', signOut: false}))
						)
					)
		)
		const fetch = yield* FetchHttpClient.Fetch
		const reading = yield* session
			.readIPhoneAccount(fetch)
			.pipe(Effect.provideService(HttpClient.HttpClient, gateway), Effect.forkChild({startImmediately: true}))
		yield* Effect.provideService(session.signOut(fetch, Effect.void), HttpClient.HttpClient, gateway)
		yield* Deferred.succeed(reply, undefined)
		yield* Fiber.join(reading)
		assert.deepStrictEqual(MutableRef.get(confirmed), [])
	})
)

it.effect(
	'a late account answer after a new sign-in never confirms the previous owner',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const nextSecret = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq'
		const stored = MutableRef.make(SECRET)
		const confirmed = MutableRef.make<readonly [string, Option.Option<string>][]>([])
		const reply = yield* Deferred.make<void>()
		const session = iphoneSession(
			ORIGINS,
			{
				confirmSessionOwner: (owner, secret) => {
					MutableRef.set(confirmed, [...MutableRef.get(confirmed), [owner, Option.fromUndefinedOr(secret)]])
				},
				readSession: () => MutableRef.get(stored),
				writeSession: secret => {
					MutableRef.set(stored, secret ?? '')
				}
			},
			(_start, callback) =>
				finish(Effect.succeed({type: 'success' as const, url: `${callback}?session=${nextSecret}`})),
			class extends WebSocket {
				constructor(url: string, protocols: readonly string[]) {
					super(url, Array.fromIterable(protocols))
				}
			}
		)
		const gateway = HttpClient.make(request =>
			Effect.as(
				Deferred.await(reply),
				HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({id: 'github:1', name: 'Owner', signOut: true}))
				)
			)
		)
		const fetch = yield* FetchHttpClient.Fetch
		const reading = yield* session
			.readIPhoneAccount(fetch)
			.pipe(Effect.provideService(HttpClient.HttpClient, gateway), Effect.forkChild({startImmediately: true}))
		yield* Option.getOrThrow(yield* session.acceptSignIn)
		yield* Deferred.succeed(reply, undefined)
		yield* Fiber.join(reading)
		assert.deepStrictEqual(MutableRef.get(confirmed), [])
		assert.strictEqual(MutableRef.get(stored), nextSecret)
	})
)

it.effect(
	'a delayed Keychain read during a tailnet fallback never erases a newly saved session',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const nextSecret = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq'
		const stored = MutableRef.make(SECRET)
		const confirmed = MutableRef.make<readonly [string, Option.Option<string>][]>([])
		const reads = MutableRef.make(0)
		const recheckStarted = yield* Deferred.make<void>()
		const releaseRecheck = yield* Deferred.make<void>()
		const session = iphoneSession(
			ORIGINS,
			{
				confirmSessionOwner: (owner, secret) => {
					MutableRef.set(confirmed, [...MutableRef.get(confirmed), [owner, Option.fromUndefinedOr(secret)]])
				},
				readSession: () => {
					if (MutableRef.incrementAndGet(reads) === 1) return MutableRef.get(stored)
					const seen = MutableRef.get(stored)
					return finish(
						Deferred.succeed(recheckStarted, undefined).pipe(
							Effect.andThen(Deferred.await(releaseRecheck)),
							Effect.as(seen)
						)
					)
				},
				writeSession: secret => {
					MutableRef.set(stored, secret ?? '')
				}
			},
			(_start, callback) =>
				finish(Effect.succeed({type: 'success' as const, url: `${callback}?session=${nextSecret}`})),
			class extends WebSocket {
				constructor(url: string, protocols: readonly string[]) {
					super(url, Array.fromIterable(protocols))
				}
			}
		)
		const gateway = HttpClient.make(request =>
			Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({id: 'github:1', name: 'Owner', signOut: false}))
				)
			)
		)
		const fetch = yield* FetchHttpClient.Fetch
		const reading = yield* session
			.readIPhoneAccount(fetch)
			.pipe(Effect.provideService(HttpClient.HttpClient, gateway), Effect.forkChild({startImmediately: true}))
		yield* Deferred.await(recheckStarted)
		const save = yield* Effect.forkChild(Option.getOrThrow(yield* session.acceptSignIn), {startImmediately: true})
		yield* Deferred.succeed(releaseRecheck, undefined)
		yield* Fiber.join(reading)
		yield* Fiber.join(save)
		assert.deepStrictEqual(MutableRef.get(confirmed), [])
		assert.strictEqual(MutableRef.get(stored), nextSecret)
	})
)

it.effect(
	'failing to clear an expired key on the tailnet fails the account read instead of admitting the admin over the old owner',
	Effect.fnUntraced(function* () {
		const finish = yield* FiberSet.makeRuntimePromise()
		const confirmed = MutableRef.make<readonly [string, Option.Option<string>][]>([])
		const session = iphoneSession(
			ORIGINS,
			{
				confirmSessionOwner: (owner, secret) => {
					MutableRef.set(confirmed, [...MutableRef.get(confirmed), [owner, Option.fromUndefinedOr(secret)]])
				},
				readSession: () => SECRET,
				writeSession: () => finish(Effect.fail(AuthError.make({message: 'Keychain is locked', reason: 'Unavailable'})))
			},
			() => finish(Effect.succeed({type: 'cancel' as const})),
			class extends WebSocket {
				constructor(url: string, protocols: readonly string[]) {
					super(url, Array.fromIterable(protocols))
				}
			}
		)
		const gateway = HttpClient.make(request =>
			Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({id: 'github:1', name: 'Owner', signOut: false}))
				)
			)
		)
		const result = yield* session
			.readIPhoneAccount(yield* FetchHttpClient.Fetch)
			.pipe(Effect.provideService(HttpClient.HttpClient, gateway), Effect.flip)
		assert.instanceOf(result, AuthError)
		assert.deepStrictEqual(MutableRef.get(confirmed), [])
	})
)
