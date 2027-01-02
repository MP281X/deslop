import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	FileSystem,
	Function,
	Layer,
	MutableRef,
	Option,
	Path,
	Predicate,
	Queue,
	Record,
	Redacted,
	Ref,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Headers, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {networksOf} from './auth.ts'
import {Callers, NOBODY, mayBeNamed} from './callers.ts'
import {Origins, originsOn} from './origins.ts'

import {
	Account,
	CLIENT_HEADER,
	Caller,
	ENDED,
	GUEST_COOKIE,
	GuestId,
	IdentifyRequest,
	PORT_HEADER,
	SESSION_COOKIE,
	UserId
} from '#shared/auth.ts'
import type {AuthError} from '#shared/auth.ts'

function named(answer: Effect.Effect<Caller, AuthError>) {
	return Effect.match(answer, {
		onFailure: error => error.reason,
		onSuccess: caller => Option.match(caller.account, {onNone: () => caller.kind, onSome: Struct.get('id')})
	})
}

it('a mere guest is never asked about again, and whoever holds a session or a device of the tailnet may be', () => {
	assert.isFalse(mayBeNamed(Headers.fromInput({})))
	assert.isFalse(mayBeNamed(Headers.fromInput({[CLIENT_HEADER]: '203.0.113.9', cookie: `${GUEST_COOKIE}=a`})))
	assert.isTrue(mayBeNamed(Headers.fromInput({[CLIENT_HEADER]: '203.0.113.9', cookie: `${SESSION_COOKIE}=a`})))
	assert.isTrue(mayBeNamed(Headers.fromInput({[CLIENT_HEADER]: '100.64.0.7'})))
	assert.isTrue(mayBeNamed(Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1', [PORT_HEADER]: '5000'})))
})

// Gateway as an app asks it: who each session or address is, an outage or a refusal, and the line that says a session ended.
const gateway = Effect.gen(function* () {
	const people = MutableRef.make<Readonly<Record<string, number>>>({a: 1, b: 2, 'device-a': 1})
	const asked = yield* Ref.make(Array.empty<IdentifyRequest>())
	const lines = yield* Queue.unbounded<string>()
	const meanwhile = MutableRef.make(Effect.void)
	const client = HttpClient.make(request => {
		function answer(response: HttpServerResponse.HttpServerResponse) {
			return Effect.succeed(HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(response)))
		}
		const body: typeof request.body = request.body
		if (!Predicate.isTagged(body, 'Uint8Array')) {
			// oxlint-disable-next-line no-restricted-properties -- A stand-in for Gateway, without a span of its own.
			return answer(HttpServerResponse.stream(pipe(lines, Stream.fromQueue, Stream.encodeText)))
		}
		const ask = Schema.decodeSync(Schema.fromJsonString(IdentifyRequest))(new TextDecoder().decode(body.body))
		// A session that ended leaves the device to say who it is.
		const found = pipe(
			[Option.map(ask.session, Redacted.value), ask.address],
			Array.getSomes,
			Array.findFirst(who => Record.get(MutableRef.get(people), who)),
			Option.getOrElse(Function.constant(0))
		)
		const account = Account.make({id: UserId.make(`github:${found}`), name: 'someone', signOut: true})
		const said = Schema.encodeSync(Caller)(
			found === 0
				? NOBODY
				: Caller.make({account: Option.some(account), guest: Option.none(), kind: 'user', owner: false})
		)
		return Effect.gen(function* () {
			yield* Ref.update(asked, Array.append(ask))
			yield* MutableRef.getAndSet(meanwhile, Effect.void)
			if (found > 400) return yield* answer(HttpServerResponse.text('No', {status: found}))
			return yield* answer(HttpServerResponse.jsonUnsafe(said))
		})
	})
	const callers = yield* Callers.layer.pipe(
		Layer.provide([
			// No key: an answer as quick as the test's own Gateway.
			FileSystem.layerNoop({}),
			Path.layer,
			Layer.succeed(HttpClient.HttpClient, client),
			Layer.succeed(Origins, originsOn('example.test', 'app', Option.some('other.it')))
		]),
		Layer.build,
		Effect.map(context => Context.get(context, Callers))
	)
	const end = pipe(lines, Queue.offer(`${ENDED}\n`), Effect.andThen(TestClock.adjust('1 milli')))
	// Hearing Gateway for the first time forgets every answer, so a test starts from there.
	yield* end
	return {
		asked: Effect.map(Ref.get(asked), Array.map(Struct.get('purpose'))),
		callers,
		// A session ended, and every app has heard so.
		end,
		// What happens while Gateway's next answer is on its way.
		meanwhile,
		people,
		// Who a page just opened belongs to, which no reused answer may say.
		recheck: (headers: Readonly<Record<string, string>>) =>
			named(callers.refresh(Headers.fromInput(headers), 'verify')),
		requests: Ref.get(asked),
		// Whose answer may be reused.
		who: (headers: Readonly<Record<string, string>>) => named(callers.identify(Headers.fromInput(headers), 'verify'))
	}
})
const browser = Record.map({a: 'a', b: 'b', c: 'c'}, secret => ({cookie: `${SESSION_COOKIE}=${secret}`}))

it.effect(
	'verification reuses its answer, as does a use without a session, but two uses by the same browser both reach Gateway',
	Effect.fnUntraced(function* () {
		const app = yield* gateway
		const headers = Headers.fromInput(browser.a)
		yield* app.callers.identify(headers, 'verify')
		yield* app.callers.identify(headers, 'verify')
		assert.deepStrictEqual(yield* app.asked, ['verify'])
		assert.deepStrictEqual(Array.map(yield* app.requests, Struct.get('app')), ['app'])
		yield* app.callers.identify(headers, 'use')
		yield* app.callers.identify(headers, 'use')
		assert.deepStrictEqual(yield* app.asked, ['verify', 'use', 'use'])
		// A widget asks by itself.
		yield* app.callers.identify(headers, 'glance')
		assert.deepStrictEqual(yield* app.asked, ['verify', 'use', 'use', 'glance'])
		// Without a session there is no use to record, so the second one is answered from the first.
		yield* app.callers.identify(Headers.empty, 'use')
		// An emptied cookie names no session either.
		yield* app.callers.identify(Headers.fromInput({cookie: `${SESSION_COOKIE}=`}), 'use')
		assert.deepStrictEqual(yield* app.asked, ['verify', 'use', 'use', 'glance', 'use'])
	}, Effect.scoped)
)

it.effect(
	'a reused answer is only ever that very caller’s',
	Effect.fnUntraced(function* () {
		const who = (yield* gateway).who
		assert.strictEqual(yield* who(browser.a), 'github:1')
		assert.strictEqual(yield* who(browser.b), 'github:2')
		assert.strictEqual(yield* who(browser.c), 'guest')
		assert.strictEqual(yield* who({[CLIENT_HEADER]: 'device-a'}), 'github:1')
		assert.strictEqual(yield* who({[CLIENT_HEADER]: 'device-b'}), 'guest')
		assert.strictEqual(yield* who({...browser.c, [CLIENT_HEADER]: 'device-a'}), 'github:1')
		assert.strictEqual(yield* who({...browser.c, [CLIENT_HEADER]: 'device-b'}), 'guest')
		assert.strictEqual(yield* who({}), 'guest')
	}, Effect.scoped)
)

it.effect(
	'who holds a port on this machine is asked anew for each call, and nobody else’s port is told',
	Effect.fnUntraced(function* () {
		const app = yield* gateway
		const here = {[CLIENT_HEADER]: '127.0.0.1', [PORT_HEADER]: '40000'}
		MutableRef.set(app.people, {'127.0.0.1': 1})
		assert.strictEqual(yield* app.who(here), 'github:1')
		assert.strictEqual((yield* app.callers.glimpse(Headers.fromInput(here))).kind, 'user')
		MutableRef.set(app.people, {})
		assert.strictEqual(yield* app.who(here), 'guest')
		assert.strictEqual((yield* app.callers.glimpse(Headers.fromInput(here))).kind, 'guest')
		yield* app.who({...here, [CLIENT_HEADER]: '203.0.113.4'})
		assert.deepStrictEqual(Array.map(yield* app.requests, Struct.get('port')), [
			...Array.replicate(Option.some('40000'), 4),
			Option.none()
		])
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
		assert.strictEqual(yield* asked.who(browser.a), 'guest')

		MutableRef.set(asked.people, {a: 1})
		assert.strictEqual(yield* asked.recheck(browser.a), 'github:1')
		MutableRef.set(asked.people, {})
		assert.strictEqual(yield* asked.recheck(browser.a), 'guest')

		MutableRef.set(asked.people, {a: 1})
		assert.strictEqual(yield* asked.recheck(browser.a), 'github:1')
		MutableRef.set(asked.people, {})
		yield* asked.end
		assert.strictEqual(yield* asked.who(browser.a), 'guest')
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
		assert.strictEqual(yield* asked.who(browser.a), 'guest')
	}, Effect.scoped)
)

it.effect(
	'what guests may use opens without Gateway, for a guest only, and is asked again half a minute later',
	Effect.fnUntraced(function* () {
		const app = yield* gateway
		const headers = Headers.fromInput(browser.a)
		MutableRef.set(app.people, {a: 503})
		assert.deepStrictEqual(yield* app.callers.glimpse(headers), NOBODY)
		assert.deepStrictEqual(yield* app.callers.glimpse(headers), NOBODY)
		assert.lengthOf(yield* app.requests, 1)
		MutableRef.set(app.people, {a: 1})
		yield* TestClock.adjust('30 seconds')
		assert.strictEqual((yield* app.callers.glimpse(headers)).kind, 'user')
	}, Effect.scoped)
)

it.effect(
	'forwards a guest’s cookie only in the shape Gateway makes, and never as the guest itself',
	Effect.fnUntraced(function* () {
		const app = yield* gateway
		const cookie = `${String.repeat('n', 22)}.${String.repeat('t', 43)}`
		for (const sent of [cookie, `${cookie}x`, String.repeat('a', 32), '']) {
			yield* app.callers.glimpse(Headers.fromInput({cookie: `${GUEST_COOKIE}=${sent}`}))
		}
		// Each of the others is the same caller without a cookie, asked about once.
		assert.deepStrictEqual(
			Array.map(yield* app.requests, request => Option.map(request.guest, Redacted.value)),
			[Option.some(cookie), Option.none()]
		)
		assert.isFalse(Schema.is(GuestId)(cookie))
	}, Effect.scoped)
)

function of(address: string) {
	return networksOf(Headers.fromInput({[CLIENT_HEADER]: address}))
}

it('counts a home by its network, however many addresses it has', () => {
	assert.deepStrictEqual(of('203.0.113.4'), ['203.0.113.4'])
	assert.deepStrictEqual(of('::ffff:203.0.113.4'), ['203.0.113.4'])
	assert.deepStrictEqual(of('2001:db8:1:2:a::1'), of('2001:db8:1:2:b::9'))
	assert.notStrictEqual(of('2001:db8:1:2::1')[0], of('2001:db8:1:3::1')[0])
	assert.strictEqual(of('2001:db8:1:2::1')[1], of('2001:db8:1:3::1')[1])
})
