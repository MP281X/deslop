import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Record,
	Redacted,
	Ref,
	Schema,
	Stream,
	Struct,
	Tracer,
	pipe
} from 'effect'

import {Headers, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import type {HttpRouter} from 'effect/http'
import type {Rpc, RpcGroup, RpcMiddleware} from 'effect/rpc'
import {TestClock} from 'effect/testing'

import {Auth, gate, optional, refusedText} from './auth.ts'
import type {AccessRoute} from './auth.ts'
import type {Routes} from './cli.ts'
import type {layerHttp} from './http.ts'
import {Origins, originsOn} from './origins.ts'
import type {layerRpc} from './rpc.ts'

import {
	AuthError,
	CLIENT_HEADER,
	CurrentUser,
	DEVELOPER,
	ENDED,
	IdentifyRequest,
	SESSION_COOKIE,
	WIDGET_HEADER
} from '#shared/auth.ts'
import type {RpcMember, User} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

function authOver(client: HttpClient.HttpClient) {
	return Auth.layer.pipe(
		Layer.provide([
			Layer.succeed(HttpClient.HttpClient, client),
			Layer.succeed(Origins, originsOn('example.test', 'app'))
		]),
		Layer.build,
		Effect.map(context => Context.get(context, Auth))
	)
}

it.effect(
	'verification reuses its answer, as does a use without a session, but two uses by the same browser both reach Gateway',
	Effect.fnUntraced(function* () {
		const asked = yield* Ref.make<readonly string[]>([])
		const Identify = Schema.fromJsonString(Schema.Struct({purpose: Schema.String}))
		const auth = yield* authOver(
			HttpClient.make(request => {
				const body: typeof request.body = request.body
				if (!Predicate.isTagged(body, 'Uint8Array')) return Effect.die('Identify must send a JSON body')
				return Option.match(Schema.decodeOption(Identify)(new TextDecoder().decode(body.body)), {
					onNone: () => Effect.die('Identify must send an IdentifyRequest JSON body'),
					onSome: decoded =>
						Array.contains(['glance', 'use', 'verify'], decoded.purpose)
							? Effect.gen(function* () {
									yield* Ref.update(asked, Array.append(decoded.purpose))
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
		assert.deepStrictEqual(yield* Ref.get(asked), ['verify'])
		yield* auth.user(headers)
		yield* TestClock.adjust('1 second')
		yield* auth.user(headers)
		assert.deepStrictEqual(yield* Ref.get(asked), ['verify', 'use', 'use'])
		// A widget asks by itself.
		yield* auth.user(Headers.set(headers, WIDGET_HEADER, '1'))
		assert.deepStrictEqual(yield* Ref.get(asked), ['verify', 'use', 'use', 'glance'])
		// Without a session there is no use to record, so the second one is answered from the first.
		yield* auth.user(Headers.empty)
		// An emptied cookie names no session either.
		yield* auth.user(Headers.fromInput({cookie: `${SESSION_COOKIE}=`}))
		assert.deepStrictEqual(yield* Ref.get(asked), ['verify', 'use', 'use', 'glance', 'use'])
	})
)

function answering(account: {readonly admin?: boolean}) {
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
		for (const account of [{admin: true}, {}]) {
			assert.strictEqual((yield* (yield* answering(account)).user(headers)).id, 'github:2')
		}
		assert.isTrue(yield* Effect.isFailure((yield* answering({admin: false})).user(headers)))
	})
)

function named(answer: Effect.Effect<Account, AuthError>) {
	return Effect.match(answer, {onFailure: error => error.reason, onSuccess: Struct.get('id')})
}

// Gateway as an app asks it: who each session or address is, an outage or a refusal, and the line that says a session ended.
const gateway = Effect.gen(function* () {
	const people = MutableRef.make<Readonly<Record<string, number>>>({a: 1, b: 2, 'device-a': 1})
	const lines = yield* Queue.unbounded<string>()
	const meanwhile = MutableRef.make(Effect.void)
	const auth = yield* authOver(
		HttpClient.make(request => {
			function answer(response: HttpServerResponse.HttpServerResponse) {
				return Effect.succeed(HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(response)))
			}
			const body: typeof request.body = request.body
			if (!Predicate.isTagged(body, 'Uint8Array')) {
				return answer(HttpServerResponse.stream(pipe(lines, Stream.fromQueue, Stream.encodeText)))
			}
			const asked = Schema.decodeSync(Schema.fromJsonString(IdentifyRequest))(new TextDecoder().decode(body.body))
			// A session that ended leaves the device to say who it is.
			const found = pipe(
				[Option.map(asked.session, Redacted.value), asked.address],
				Array.getSomes,
				Array.findFirst(who => Record.get(MutableRef.get(people), who)),
				Option.getOrElse(Function.constant(401))
			)
			return Effect.gen(function* () {
				yield* MutableRef.getAndSet(meanwhile, Effect.void)
				if (found > 400) return yield* answer(HttpServerResponse.text('No', {status: found}))
				return yield* answer(
					HttpServerResponse.jsonUnsafe({admin: true, id: `github:${found}`, name: 'someone', signOut: true})
				)
			})
		})
	)
	const end = pipe(lines, Queue.offer(`${ENDED}\n`), Effect.andThen(TestClock.adjust('1 milli')))
	// Hearing Gateway for the first time forgets every answer, so a test starts from there.
	yield* end
	return {
		// A session ended, and every app has heard so.
		end,
		// What happens while Gateway's next answer is on its way.
		meanwhile,
		people,
		// Who a page just opened belongs to, which no reused answer may say.
		recheck: (headers: Readonly<Record<string, string>>) => named(auth.recheck(Headers.fromInput(headers))),
		// Whose answer may be reused.
		who: (headers: Readonly<Record<string, string>>) => named(auth.account(Headers.fromInput(headers)))
	}
})
const browser = Record.map({a: 'a', b: 'b', c: 'c'}, secret => ({cookie: `${SESSION_COOKIE}=${secret}`}))

it.effect(
	'a reused answer is only ever that very caller’s',
	Effect.fnUntraced(function* () {
		const who = (yield* gateway).who
		assert.strictEqual(yield* who(browser.a), 'github:1')
		assert.strictEqual(yield* who(browser.b), 'github:2')
		assert.strictEqual(yield* who(browser.c), 'SignIn')
		assert.strictEqual(yield* who({[CLIENT_HEADER]: 'device-a'}), 'github:1')
		assert.strictEqual(yield* who({[CLIENT_HEADER]: 'device-b'}), 'SignIn')
		assert.strictEqual(yield* who({...browser.c, [CLIENT_HEADER]: 'device-a'}), 'github:1')
		assert.strictEqual(yield* who({...browser.c, [CLIENT_HEADER]: 'device-b'}), 'SignIn')
		assert.strictEqual(yield* who({}), 'SignIn')
	}, Effect.scoped)
)

it.effect(
	'a refusal or an outage is asked again at once, and a yes lasts thirty seconds or until Gateway says access changed',
	Effect.fnUntraced(function* () {
		const asked = yield* gateway
		for (const refusal of [
			[401, 'SignIn'],
			[403, 'Refused'],
			[503, 'Unavailable']
		] as const) {
			MutableRef.set(asked.people, {a: refusal[0]})
			assert.strictEqual(yield* asked.who(browser.a), refusal[1])
		}
		MutableRef.set(asked.people, {a: 1})
		assert.strictEqual(yield* asked.who(browser.a), 'github:1')
		MutableRef.set(asked.people, {})
		yield* TestClock.adjust('29 seconds')
		assert.strictEqual(yield* asked.who(browser.a), 'github:1')
		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* asked.who(browser.a), 'SignIn')

		MutableRef.set(asked.people, {a: 1})
		assert.strictEqual(yield* asked.who(browser.a), 'github:1')
		MutableRef.set(asked.people, {})
		assert.strictEqual(yield* asked.recheck(browser.a), 'SignIn')

		MutableRef.set(asked.people, {a: 1})
		assert.strictEqual(yield* asked.who(browser.a), 'github:1')
		MutableRef.set(asked.people, {})
		yield* asked.end
		assert.strictEqual(yield* asked.who(browser.a), 'SignIn')
	}, Effect.scoped)
)

it.effect(
	'a yes on its way while the session ends is not kept',
	Effect.fnUntraced(function* () {
		const asked = yield* gateway
		MutableRef.set(
			asked.meanwhile,
			Effect.andThen(
				asked.end,
				Effect.sync(() => MutableRef.set(asked.people, {}))
			)
		)
		assert.strictEqual(yield* asked.who(browser.a), 'github:1')
		assert.strictEqual(yield* asked.who(browser.a), 'SignIn')
	}, Effect.scoped)
)

// One stand-in Gateway: no header is anonymous, `owner` is the one person let in, `outage` cannot be answered.
const gateAuth = Context.get(
	Auth.makeContext(headers => {
		const caller = headers['x-caller']
		if (caller === 'outage') {
			return Effect.fail(AuthError.make({message: 'Gateway is down', reason: 'Unavailable'}))
		}
		if (caller === 'owner') {
			return Effect.succeed(Account.make({id: DEVELOPER.id, name: DEVELOPER.name, signOut: false}))
		}
		return Effect.fail(AuthError.make({message: 'Sign in first', reason: 'SignIn'}))
	}),
	Auth
)

it.effect(
	'optional identity leaves an outage to the app and never admits an anonymous caller',
	Effect.fnUntraced(function* () {
		assert.isTrue(Option.isNone(yield* optional(gateAuth.user(Headers.empty))))
		assert.isTrue(Option.isSome(yield* optional(gateAuth.user(Headers.fromInput({'x-caller': 'owner'})))))
		const outage = yield* Effect.flip(optional(gateAuth.user(Headers.fromInput({'x-caller': 'outage'}))))
		assert.strictEqual(outage.reason, 'Unavailable')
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
