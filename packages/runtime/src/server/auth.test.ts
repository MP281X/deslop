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

import {Auth, gate, optionalUser, refusedText} from './auth.ts'
import type {AccessRoute} from './auth.ts'
import type {Routes} from './cli.ts'
import type {layerHttp, layerRpc} from './http.ts'
import {Origins, originsOn} from './origins.ts'

import {
	AuthError,
	AuthReason,
	CHANGES_TYPE,
	CLIENT_HEADER,
	CurrentUser,
	DEVELOPER,
	IdentifyRequest,
	SESSION_COOKIE
} from '#shared/auth.ts'
import type {RpcMember, User} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

// The end of session `a`: Gateway names a session by its secret's hash.
const ENDED = '{"sessions":["ypeBEsobvcr6wjGzmiPcTaeG7_gUfE5yuYB3ha_uSLs"]}\n'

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
						Array.contains(['use', 'verify'], decoded.purpose)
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
		// Without a session there is no use to record, so the second one is answered from the first.
		yield* auth.user(Headers.empty)
		yield* auth.user(Headers.empty)
		assert.deepStrictEqual(yield* Ref.get(asked), ['verify', 'use', 'use', 'use'])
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

function named(answer: Effect.Effect<Account, AuthError>) {
	return Effect.match(answer, {onFailure: error => error.reason._tag, onSuccess: Struct.get('id')})
}

// Gateway as an app asks it: who each session or address is, an outage or a refusal, and the lines that say whose access changed.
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
				return answer(
					HttpServerResponse.stream(Stream.encodeText(Stream.fromQueue(lines)), {contentType: CHANGES_TYPE})
				)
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
	// Hearing Gateway for the first time forgets every answer, so a test starts from there.
	const follower = yield* auth.follow(Headers.empty)
	yield* Queue.offer(lines, '\n')
	yield* follower.connected
	return {
		follow: (headers: Readonly<Record<string, string>>) => auth.follow(Headers.fromInput(headers)),
		lines,
		// What happens while Gateway's next answer is on its way.
		meanwhile,
		people,
		// Who a page just opened belongs to, which no reused answer may say.
		recheck: (headers: Readonly<Record<string, string>>) => named(auth.recheck(Headers.fromInput(headers))),
		// Who a page left open, whose answer may be reused, is said to belong to.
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
		const follower = yield* asked.follow(browser.a)
		yield* Queue.offer(asked.lines, ENDED)
		yield* follower.named
		assert.strictEqual(yield* asked.who(browser.a), 'SignIn')
	}, Effect.scoped)
)

it.effect(
	'an answer from before a change is asked again, however late it comes',
	Effect.fnUntraced(function* () {
		const asked = yield* gateway
		const follower = yield* asked.follow(browser.a)
		for (const ask of [asked.who, asked.recheck]) {
			MutableRef.set(asked.people, {a: 1})
			MutableRef.set(
				asked.meanwhile,
				Effect.gen(function* () {
					MutableRef.set(asked.people, {})
					yield* Queue.offer(asked.lines, ENDED)
					yield* follower.named
				})
			)
			assert.strictEqual(yield* ask(browser.a), 'SignIn')
		}
	}, Effect.scoped)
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
