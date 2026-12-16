import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, Layer, Number, Option, Predicate, Ref, Schema, Struct} from 'effect'

import {Headers, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import type {HttpRouter} from 'effect/http'
import type {Rpc, RpcGroup, RpcMiddleware} from 'effect/rpc'
import {TestClock} from 'effect/testing'

import {Auth, asAdmin, gate, optionalUser, refusedText} from './auth.ts'
import type {AccessRoute} from './auth.ts'
import type {Routes} from './cli.ts'
import type {layerHttp, layerRpc} from './http.ts'
import {Origins} from './origins.ts'

import {AuthError, AuthReason, CurrentAdmin, CurrentUser, DEVELOPER, SESSION_COOKIE} from '#shared/auth.ts'
import type {RpcAdmin, RpcMember, User} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

it.effect(
	'verification reuses its answer but two uses by the same browser both reach Auth',
	Effect.fnUntraced(function* () {
		const lookups = yield* Ref.make(0)
		const Identify = Schema.fromJsonString(Schema.Struct({purpose: Schema.String}))
		const client = HttpClient.make(request => {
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
									HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe(Struct.assign(DEVELOPER, {signOut: true})))
								)
							})
						: Effect.die('Identify must send an IdentifyRequest JSON body')
			})
		})
		const auth = Context.get(
			yield* Layer.build(
				Layer.provide(Auth.layer, [
					Layer.succeed(HttpClient.HttpClient, client),
					Layer.succeed(
						Origins,
						Origins.of({
							app: new URL('https://app.example.test'),
							domain: Option.some({
								auth: new URL('https://auth.example.test'),
								gateway: new URL('https://gateway.example.test'),
								traces: new URL('https://scope.example.test')
							})
						})
					)
				])
			),
			Auth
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

// One stand-in Auth: no header is anonymous, `member` and `admin` name people, `outage` cannot be answered.
const gateAuth = Context.get(
	Auth.makeContext(headers => {
		const caller = headers['x-caller']
		if (caller === 'outage') {
			return Effect.fail(AuthError.make({message: 'Auth is down', reason: AuthReason.cases.Unavailable.make({})}))
		}
		if (caller === 'member' || caller === 'admin') {
			return Effect.succeed(Account.make(Struct.assign(DEVELOPER, {admin: caller === 'admin', signOut: false})))
		}
		return Effect.fail(AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})}))
	}),
	Auth
)

it.effect(
	'optional identity leaves an outage to the app and never admits an anonymous caller as a member',
	Effect.fnUntraced(function* () {
		assert.isTrue(Option.isNone(yield* optionalUser(gateAuth, Headers.empty)))
		assert.isTrue(Option.isSome(yield* optionalUser(gateAuth, Headers.fromInput({'x-caller': 'member'}))))
		const outage = yield* Effect.flip(optionalUser(gateAuth, Headers.fromInput({'x-caller': 'outage'})))
		assert.strictEqual(outage.reason._tag, 'Unavailable')
	})
)

const admitted = Effect.as(CurrentUser, HttpServerResponse.empty({status: 200}))

function status(caller: string, handler: (user: User) => Effect.Effect<HttpServerResponse.HttpServerResponse>) {
	return Effect.map(gate(gateAuth, Headers.fromInput({'x-caller': caller}), refusedText, handler), Struct.get('status'))
}

it.effect(
	'the gate refuses anonymous callers, keeps members from admin routes and answers an outage as one',
	Effect.fnUntraced(function* () {
		const admin = asAdmin(Effect.as(CurrentAdmin, HttpServerResponse.empty({status: 200})), refusedText)
		assert.deepStrictEqual(
			yield* Effect.all(
				[
					status('none', user => Effect.provideService(admitted, CurrentUser, user)),
					status('member', user => Effect.provideService(admitted, CurrentUser, user)),
					status('outage', user => Effect.provideService(admitted, CurrentUser, user)),
					status('member', admin),
					status('admin', admin)
				],
				{concurrency: 1}
			),
			[401, 200, 503, 403, 200]
		)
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
		RefusedGroup<Canary<typeof RpcAdmin>>,
		RefusedGroup<Canary<typeof RpcMember | typeof RpcAdmin>>,
		RefusedRoutes<ReturnType<typeof HttpRouter.add<never, never>>>,
		RefusedRoutes<ReturnType<typeof layerHttp<readonly [AccessRoute<never, CurrentUser>], never, never>>>
	] = [true, true, false, true, true]
	assert.deepStrictEqual(refused, [true, true, false, true, true])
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
