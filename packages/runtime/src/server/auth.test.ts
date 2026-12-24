import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, Layer, Number, Option, Predicate, Ref, Schema, Struct, Tracer} from 'effect'

import {Headers, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import type {HttpRouter} from 'effect/http'
import type {Rpc, RpcGroup, RpcMiddleware} from 'effect/rpc'
import {TestClock} from 'effect/testing'

import {Auth, gate, optionalUser, refusedText} from './auth.ts'
import type {AccessRoute} from './auth.ts'
import type {Routes} from './cli.ts'
import type {layerHttp, layerRpc} from './http.ts'
import {Origins} from './origins.ts'

import {AuthError, AuthReason, CurrentUser, DEVELOPER, SESSION_COOKIE} from '#shared/auth.ts'
import type {RpcMember, User} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

function authOver(client: HttpClient.HttpClient) {
	return Auth.layer.pipe(
		Layer.provide([
			Layer.succeed(HttpClient.HttpClient, client),
			Layer.succeed(
				Origins,
				Origins.of({
					app: new URL('https://app.example.test'),
					domain: Option.some({
						gateway: new URL('https://gateway.example.test'),
						traces: new URL('https://scope.example.test')
					})
				})
			)
		]),
		Layer.build,
		Effect.map(context => Context.get(context, Auth))
	)
}

it.effect(
	'verification reuses its answer but two uses by the same browser both reach Gateway',
	Effect.fnUntraced(function* () {
		const lookups = yield* Ref.make(0)
		const Identify = Schema.fromJsonString(Schema.Struct({purpose: Schema.String}))
		const auth = yield* authOver(
			HttpClient.make(request => {
				const body: typeof request.body = request.body
				if (!Predicate.isTagged(body, 'Uint8Array')) return Effect.die('Identify must send a JSON body')
				return Option.match(Schema.decodeOption(Identify)(new TextDecoder().decode(body.body)), {
					onNone: () => Effect.die('Identify must send an IdentifyRequest JSON body'),
					onSome: decoded =>
						Array.contains(['use', 'verify'], decoded.purpose)
							? Effect.gen(function* () {
									yield* Ref.update(lookups, Number.increment)
									return HttpClientResponse.fromWeb(
										request,
										HttpServerResponse.toWeb(
											HttpServerResponse.jsonUnsafe(Struct.assign(DEVELOPER, {admin: true, signOut: true}))
										)
									)
								})
							: Effect.die('Identify must send an IdentifyRequest JSON body')
				})
			})
		)
		const headers = Headers.fromInput({cookie: `${SESSION_COOKIE}=scratch`})
		yield* auth.account(headers)
		yield* auth.account(headers)
		assert.equal(yield* Ref.get(lookups), 1)
		yield* auth.user(headers)
		yield* TestClock.adjust('1 second')
		yield* auth.user(headers)
		assert.equal(yield* Ref.get(lookups), 3)
	})
)

function answering(account: {readonly admin: boolean}) {
	return authOver(
		HttpClient.make(request =>
			Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(
						HttpServerResponse.jsonUnsafe({...account, id: 'github:2', name: 'someone', signOut: true})
					)
				)
			)
		)
	)
}

it.effect(
	'lets in only whom Gateway names the owner: a member an older Gateway still answers for is nobody',
	Effect.fnUntraced(function* () {
		const headers = Headers.fromInput({cookie: `${SESSION_COOKIE}=scratch`})
		assert.strictEqual((yield* (yield* answering({admin: true})).user(headers)).id, 'github:2')
		assert.isTrue(yield* Effect.isFailure((yield* answering({admin: false})).user(headers)))
	})
)

// One stand-in Gateway: no header is anonymous, `owner` is the one person let in, `outage` cannot be answered.
const gateAuth = Context.get(
	Auth.makeContext(headers => {
		const caller = headers['x-caller']
		if (caller === 'outage') {
			return Effect.fail(AuthError.make({message: 'Gateway is down', reason: AuthReason.cases.Unavailable.make({})}))
		}
		if (caller === 'owner') {
			return Effect.succeed(Account.make({id: DEVELOPER.id, name: DEVELOPER.name, signOut: false}))
		}
		return Effect.fail(AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})}))
	}),
	Auth
)

it.effect(
	'optional identity leaves an outage to the app and never admits an anonymous caller',
	Effect.fnUntraced(function* () {
		assert.isTrue(Option.isNone(yield* optionalUser(gateAuth, Headers.empty)))
		assert.isTrue(Option.isSome(yield* optionalUser(gateAuth, Headers.fromInput({'x-caller': 'owner'}))))
		const outage = yield* Effect.flip(optionalUser(gateAuth, Headers.fromInput({'x-caller': 'outage'})))
		assert.strictEqual(outage.reason._tag, 'Unavailable')
	})
)

const admitted = Effect.as(CurrentUser, HttpServerResponse.empty({status: 200}))

function status(caller: string, handler: (user: User) => Effect.Effect<HttpServerResponse.HttpServerResponse>) {
	return Effect.map(gate(gateAuth, Headers.fromInput({'x-caller': caller}), refusedText, handler), Struct.get('status'))
}

it.effect(
	'the gate refuses anonymous callers and answers an outage as one',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			yield* Effect.all(
				[
					status('none', user => Effect.provideService(admitted, CurrentUser, user)),
					status('owner', user => Effect.provideService(admitted, CurrentUser, user)),
					status('outage', user => Effect.provideService(admitted, CurrentUser, user))
				],
				{concurrency: 1}
			),
			[401, 200, 503]
		)
	})
)

it.effect(
	'what a handler says of its request lands on the request, not on a span of the gate',
	Effect.fnUntraced(function* () {
		const marked = yield* Effect.provideService(
			Effect.useSpan('POST /mcp', span =>
				status('owner', () =>
					Effect.as(Effect.annotateCurrentSpan('rpc.stream', true), HttpServerResponse.empty())
				).pipe(
					Effect.withParentSpan(span),
					Effect.map(() => span.attributes.get('rpc.stream'))
				)
			),
			Tracer.Tracer,
			Tracer.make({span: options => new Tracer.NativeSpan(options)})
		)
		assert.isTrue(marked)
	})
)

// Each canary is `true` only while the compiler refuses that surface; one it accepts, or one turned `any` by an upgrade, stops this file compiling.
type RefusedRoutes<L> = [L] extends [Routes<never, never>] ? false : true
type RefusedGroup<Rpcs extends Rpc.Any> = [RpcGroup.RpcGroup<Rpcs>] extends [
	Parameters<typeof layerRpc<Rpcs, never, never>>[0]['group']
]
	? false
	: true
type Canary<Middleware extends RpcMiddleware.AnyService> = Rpc.Rpc<
	'canary.read',
	Schema.Void,
	Schema.Void,
	Schema.Never,
	Middleware
>

it('the compiler refuses a surface that does not name who may call it', () => {
	const refused: [
		RefusedGroup<Canary<never>>,
		RefusedGroup<Canary<typeof RpcMember>>,
		RefusedRoutes<ReturnType<typeof HttpRouter.add<never, never>>>,
		RefusedRoutes<ReturnType<typeof layerHttp<readonly [AccessRoute<never, CurrentUser>], never, never>>>
	] = [true, false, true, true]
	assert.deepStrictEqual(refused, [true, false, true, true])
})

type Sends<Payload extends Schema.Top> = Rpc.Rpc<'canary.write', Payload, Schema.Void, Schema.Never, typeof RpcMember>

it('the compiler refuses a payload that names its caller or an id without a brand', () => {
	const refused: [
		RefusedGroup<Sends<Schema.Struct<{readonly owner: Schema.String; readonly title: Schema.String}>>>,
		RefusedGroup<Sends<Schema.Struct<{readonly noteId: Schema.String}>>>,
		RefusedGroup<Sends<Schema.Struct<{readonly id: Schema.brand<Schema.String, 'NoteId'>}>>>
	] = [true, true, false]
	assert.deepStrictEqual(refused, [true, true, false])
})
