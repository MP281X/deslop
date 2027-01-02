import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, FileSystem, Layer, MutableRef, Option, Path, Struct} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- the budget is spent per request, before the service is asked.
import {HttpRouter, HttpServerRequest} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Auth} from '@deslop/runtime/server/auth'
import {AppRouter, layerAppRouter} from '@deslop/runtime/server/router'
import {Account, AuthError, CLIENT_HEADER, Caller, UserId} from '@deslop/runtime/shared/auth'

import type {Origin} from './contract.ts'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the budget is counted in the route itself, so the route is what is asked.
import {ingestionHttp} from './handlers.ts'
import {Ingestion} from './server.ts'

const OWNER = Caller.make({
	account: Option.some(Account.make({id: UserId.make('github:1'), name: 'Owner', signOut: true})),
	guest: Option.none(),
	kind: 'admin',
	owner: true
})

// Whom each export that got in was saved as.
const saved = MutableRef.make(Array.empty<Origin>())

const layer = ingestionHttp.pipe(
	Layer.provideMerge(layerAppRouter),
	Layer.provide(HttpRouter.layer),
	Layer.provide(
		Layer.mock(Auth, {
			identify: headers => {
				assert.notStrictEqual(headers[CLIENT_HEADER], '127.0.0.1', 'an app here is known without asking')
				if (headers['cookie'] === 'down') {
					return Effect.fail(AuthError.make({message: 'Down', reason: 'Unavailable'}))
				}
				return Effect.succeed(
					headers['cookie'] === 'owner'
						? OWNER
						: Caller.make({account: Option.none(), guest: Option.none(), kind: 'guest', owner: false})
				)
			}
		})
	),
	Layer.provide([
		FileSystem.layerNoop({exists: () => Effect.succeed(true), readFileString: () => Effect.succeed('key')}),
		Path.layer
	]),
	Layer.provide(
		Layer.mock(Ingestion, {
			ingestTraces: (_, origin) => Effect.asVoid(Effect.sync(() => MutableRef.update(saved, Array.append(origin))))
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'one flooding sender spends only its own minute, and the owner’s apps have twice a stranger’s',
		Effect.fnUntraced(function* () {
			const serve = Effect.mapError(
				// oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- the router leaves its routes’ errors untyped.
				(yield* AppRouter).router.asHttpEffect(),
				cause => new Cause.UnknownError(cause)
			)
			function send(headers: Readonly<Record<string, string>>) {
				const request = new Request('https://scope.example.test/v1/traces', {
					// Its one record is unreadable: a refusal would silence the app that sent it.
					body: '{"resourceSpans":[{"scopeSpans":[{"spans":[{"spanId":"abc"}]}]}]}',
					headers: {'content-type': 'application/json', ...headers},
					method: 'POST'
				})
				return serve.pipe(
					Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
					Effect.map(Struct.get('status')),
					Effect.scoped
				)
			}
			const [flood, other, owner] = [
				{[CLIENT_HEADER]: '203.0.113.4'},
				{[CLIENT_HEADER]: '203.0.113.5'},
				{[CLIENT_HEADER]: '203.0.113.4', cookie: 'owner'}
			]
			// How many of `count` exports got in.
			function admitted(headers: Readonly<Record<string, string>>, count: number) {
				return send(headers).pipe(Effect.replicateEffect(count), Effect.map(Array.countBy(status => status === 200)))
			}
			assert.strictEqual(yield* admitted(flood, 601), 600)
			assert.strictEqual(yield* admitted(owner, 1201), 1200)
			assert.deepStrictEqual(
				[Array.dedupeAdjacent(MutableRef.get(saved)), MutableRef.get(saved).length],
				[['anonymous', 'identified'], 1800]
			)
			// The owner's budget is one, wherever they are.
			assert.strictEqual(yield* send({...owner, ...other}), 429)
			assert.strictEqual(yield* send(other), 200)
			assert.strictEqual(yield* send(flood), 429)
			assert.strictEqual(yield* send({cookie: 'down'}), 503)
			// The apps on this machine say so by its key, which is worth nothing from elsewhere.
			assert.strictEqual(yield* admitted({authorization: 'Bearer key', [CLIENT_HEADER]: '127.0.0.1'}, 1201), 1200)
			assert.deepStrictEqual(Array.last(MutableRef.get(saved)), Option.some('identified'))
			assert.strictEqual(yield* send({authorization: 'Bearer key', [CLIENT_HEADER]: '203.0.113.6'}), 200)
			assert.deepStrictEqual(Array.last(MutableRef.get(saved)), Option.some('anonymous'))
			yield* TestClock.adjust('59 seconds')
			assert.strictEqual(yield* send(flood), 429)
			yield* TestClock.adjust('1 second')
			assert.strictEqual(yield* send(flood), 200)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'a page may send the header its exporter names itself in, or Safari sends nothing',
		Effect.fnUntraced(function* () {
			const asked = new Request('https://scope.example.test/v1/traces', {
				headers: {'access-control-request-method': 'POST', origin: 'https://signal.example.test'},
				method: 'OPTIONS'
			})
			const response = yield* Effect.mapError(
				// oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- the router leaves its routes’ errors untyped.
				(yield* AppRouter).router.asHttpEffect(),
				cause => new Cause.UnknownError(cause)
			).pipe(
				Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(asked)),
				Effect.scoped
			)
			assert.strictEqual(response.headers['access-control-allow-headers'], 'content-type,user-agent')
		})
	)
)
