import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ByteSize,
	Context,
	DateTime,
	Effect,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Record,
	Redacted,
	Schema,
	Stream,
	String,
	Struct
} from 'effect'

import type {HttpClientRequest} from 'effect/http'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- what leaves the proxy is judged by the request that came in.
import {
	FetchHttpClient,
	HttpClient,
	HttpClientResponse,
	HttpIncomingMessage,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- a store that cannot be read is made by taking its table away.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {DEVELOPER, SESSION_COOKIE, User, UserId} from '@deslop/runtime/shared/auth'
import type {AuthError} from '@deslop/runtime/shared/auth'

import type {AiKeyId} from './contract.ts'
import {AiProxy} from './server.ts'

const TO_CLAUDE = {messages: [], model: 'claude-opus-5-6'}
const TO_GEMINI = 'google/v1beta/models/gemini-3.5-flash-lite:generateContent'
const SOMEBODY = User.make({id: UserId.make('github:2'), name: 'somebody'})

it.layer(
	AiProxy.layer.pipe(
		Layer.provideMerge(layerMemoryStore),
		Layer.provide(Layer.mergeAll(NodeCrypto.layer, FetchHttpClient.layer))
	)
)(test =>
	test.effect(
		'a delete takes only its owner’s key it names, never one saved in its place',
		Effect.fnUntraced(function* () {
			const ai = yield* AiProxy
			const owner = UserId.make('github:1')
			function save(secret: string) {
				return ai.setKey(owner, Redacted.make(secret))
			}
			// So short a key would be shown whole.
			yield* save('sk-ant-1234')
			assert.deepStrictEqual(Array.map(yield* ai.keys(owner), Struct.get('last4')), [''])
			yield* save('sk-ant-first-000000001111')
			const [first] = yield* ai.keys(owner)
			if (Predicate.isUndefined(first)) return assert.fail('Expected a key')
			yield* Effect.flip(ai.removeKey(UserId.make('github:2'), first.keyId))
			assert.deepStrictEqual(yield* ai.keys(owner), [first])

			yield* save('sk-ant-second-00000002222')
			yield* Effect.flip(ai.removeKey(owner, first.keyId))
			const [second] = yield* ai.keys(owner)
			if (Predicate.isUndefined(second)) return assert.fail('Expected the key saved since')
			assert.strictEqual(second.last4, '2222')
			yield* save('oc_sk_other_00000004444')
			yield* ai.removeKey(owner, second.keyId)
			assert.deepStrictEqual(Array.map(yield* ai.keys(owner), Struct.get('last4')), ['4444'])

			// Refused calls add up from the first until one is accepted, never on a key saved since.
			yield* save('sk-ant-third-000000003333')
			const [third] = yield* ai.keys(owner)
			if (Predicate.isUndefined(third)) return assert.fail('Expected the third key')
			const answers = Effect.fnUntraced(function* (id: AiKeyId, statuses: readonly number[]) {
				for (const status of statuses) {
					yield* ai.mark({at: yield* DateTime.now, keyId: id, owner, provider: 'anthropic', status})
					yield* TestClock.adjust('1 hour')
				}
				const [key] = yield* ai.keys(owner)
				return [key?.refusedCalls, key?.refusedSince]
			})
			assert.deepStrictEqual(yield* answers(second.keyId, [401]), [0, Option.none()])
			assert.deepStrictEqual(yield* answers(third.keyId, [401, 402]), [2, Option.some(DateTime.makeUnsafe(3_600_000))])
			assert.deepStrictEqual(yield* answers(third.keyId, [200]), [0, Option.none()])
		})
	)
)

// What a provider is sent, but for the headers that describe its body, and what a redirect would do with it.
function outgoing(request: HttpClientRequest.HttpClientRequest, context: Context.Context<never>) {
	return {
		headers: Record.filter(request.headers, (_, name) => !String.startsWith(name, 'content-')),
		redirect: Context.getOrUndefined(context, FetchHttpClient.RequestInit)?.redirect,
		url: request.url
	}
}

// The proxy, and all it sent for a call.
const forwarding = Effect.gen(function* () {
	const sent = MutableRef.make(Array.empty<ReturnType<typeof outgoing>>())
	const provider = MutableRef.make({body: '{}', status: 200})
	const built = yield* Layer.build(
		AiProxy.layer.pipe(
			Layer.provideMerge(layerMemoryStore),
			Layer.provide(
				Layer.merge(
					NodeCrypto.layer,
					Layer.succeed(
						HttpClient.HttpClient,
						HttpClient.make((request, _url, _signal, fiber) => {
							MutableRef.update(sent, Array.append(outgoing(request, fiber.context)))
							return Effect.succeed(
								HttpClientResponse.fromWeb(
									request,
									HttpServerResponse.toWeb(
										HttpServerResponse.text(MutableRef.get(provider).body, {
											headers: {'set-cookie': 'a=b'},
											status: MutableRef.get(provider).status
										})
									)
								)
							)
						})
					)
				)
			)
		)
	)
	const ai = Context.get(built, AiProxy)
	for (const secret of ['sk-ant-own-00000000', 'oc_sk_own_00000000']) {
		yield* ai.setKey(DEVELOPER.id, Redacted.make(secret))
	}
	return {
		ai,
		breakStore: Context.get(built, SqlClient.SqlClient)`DROP TABLE ai_keys`,
		call: Effect.fnUntraced(function* (
			rest: string,
			options: {
				readonly as?: User
				readonly body?: Schema.Json
				readonly type?: string
				// Runs while the body is still on its way.
				readonly uploading?: Effect.Effect<void, AuthError>
			} = {}
		) {
			MutableRef.set(sent, [])
			// oxlint-disable-next-line @deslop/lint/test-boundaries -- what leaves the proxy is judged by the request that came in.
			const request = new Request(`https://gateway.example.test/ai/${rest}`, {
				headers: {
					'anthropic-version': '2023-06-01',
					authorization: 'Bearer from-the-caller',
					'content-type': options.type ?? 'application/json',
					cookie: `${SESSION_COOKIE}=secret`,
					'x-api-key': 'from-the-caller',
					'x-forwarded-for': '100.64.0.1'
				},
				method: Predicate.isUndefined(options.body) ? 'GET' : 'POST',
				...(Predicate.isNotUndefined(options.body) && {
					body: yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(options.body).pipe(
						Effect.tap(options.uploading ?? Effect.void),
						Stream.fromEffect,
						Stream.encodeText,
						Stream.toReadableStreamEffect()
					),
					duplex: 'half'
				})
			})
			const answer = yield* Effect.provideService(
				Effect.scoped(ai.proxy(options.as ?? DEVELOPER, rest)),
				HttpServerRequest.HttpServerRequest,
				HttpServerRequest.fromWeb(request)
			)
			return {
				headers: answer.headers,
				sent: MutableRef.get(sent),
				status: answer.status,
				text: yield* Effect.promise(() => HttpServerResponse.toWeb(answer).text())
			}
		}),
		provider,
		sent
	}
})

it.effect(
	'each key goes only to its own provider, and nothing that names the caller goes with it',
	Effect.fnUntraced(function* () {
		const forwarded = yield* forwarding
		yield* forwarded.ai.setKey(SOMEBODY.id, Redacted.make('sk-ant-other-00000000'))
		const claude = yield* forwarded.call('anthropic/v1/messages?beta=true', {body: TO_CLAUDE})
		assert.deepStrictEqual(claude.sent, [
			{
				headers: {'anthropic-version': '2023-06-01', 'x-api-key': 'sk-ant-own-00000000'},
				redirect: 'error',
				url: 'https://api.anthropic.com/v1/messages?beta=true'
			}
		])
		assert.isUndefined(claude.headers['set-cookie'])
		// What the provider said of the key that was used is kept on that key alone.
		const said = Effect.map(
			Effect.all([forwarded.ai.keys(DEVELOPER.id), forwarded.ai.keys(SOMEBODY.id)], {concurrency: 1}),
			keys => Array.map(Array.flatten(keys), key => [key.provider, Option.getOrUndefined(key.lastStatus)])
		)
		assert.deepStrictEqual(yield* said, [
			['anthropic', 200],
			['opencode', undefined],
			['anthropic', undefined]
		])
		assert.deepStrictEqual((yield* forwarded.call(TO_GEMINI, {body: {}})).sent, [
			{
				headers: {'anthropic-version': '2023-06-01', authorization: 'Bearer oc_sk_own_00000000'},
				redirect: 'error',
				url: `https://opencode.ai/inference/${TO_GEMINI}`
			}
		])
	}, Effect.scoped)
)

it.effect(
	'a key whose money is used up says so from the first call, the app hears it in our words, and an accepted call clears it',
	Effect.fnUntraced(function* () {
		const forwarded = yield* forwarding
		const ask = Effect.fnUntraced(function* (status: number, message: string) {
			const body = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Json))({error: {message}, type: 'error'})
			MutableRef.set(forwarded.provider, {body, status})
			const heard = yield* forwarded.call('anthropic/v1/messages', {body: TO_CLAUDE})
			const [key] = yield* forwarded.ai.keys(DEVELOPER.id)
			return [
				heard.status,
				heard.text === body,
				Option.getOrUndefined(key?.lastStatus ?? Option.none()),
				key?.refusedCalls
			]
		})
		assert.deepStrictEqual(yield* ask(400, 'Your credit balance is too low'), [402, false, 402, 1])
		// What is about the call passes as it came and leaves the key as it was.
		assert.deepStrictEqual(yield* ask(400, 'max_tokens: Field required'), [400, true, 402, 1])
		assert.deepStrictEqual(yield* ask(200, 'Hello'), [200, true, 200, 0])
		assert.deepStrictEqual(yield* ask(401, 'invalid x-api-key'), [401, false, 401, 1])
	}, Effect.scoped)
)

it.effect(
	'nothing is sent for a call the policy refuses, or for someone without a key',
	Effect.fnUntraced(function* () {
		const forwarded = yield* forwarding
		for (const path of [
			'v1/messages',
			'anthropic/v1/messages/../organizations',
			'anthropic/v1/messages?beta=true&x=1',
			'anthropic/v1/messages/batches',
			'google/v1beta/models/claude-opus-5-6:generateContent',
			'google/v1beta/models/gemini-%252e%252e:generateContent',
			'google/v1beta/models/gemini/../x:generateContent'
		]) {
			const answer = yield* forwarded.call(path, {body: TO_CLAUDE})
			assert.deepStrictEqual([answer.status, answer.sent.length], [404, 0], path)
		}
		assert.strictEqual((yield* forwarded.call('anthropic/v1/messages')).status, 404)
		const without = yield* forwarded.call('anthropic/v1/messages', {as: SOMEBODY, body: TO_CLAUDE})
		assert.deepStrictEqual([without.status, without.sent.length], [402, 0])
		const plain = yield* forwarded.call('anthropic/v1/messages', {body: TO_CLAUDE, type: 'text/plain'})
		assert.deepStrictEqual([plain.status, plain.sent.length], [415, 0])
		const large = yield* Effect.provideService(
			forwarded.call('anthropic/v1/messages', {body: TO_CLAUDE}),
			HttpIncomingMessage.MaxBodySize,
			ByteSize.bytes(8)
		)
		assert.deepStrictEqual([large.status, large.sent.length], [400, 0])
		const [key] = yield* forwarded.ai.keys(DEVELOPER.id)
		if (Predicate.isUndefined(key)) return assert.fail('Expected a key')
		const revoked = yield* forwarded.call('anthropic/v1/messages', {
			body: TO_CLAUDE,
			uploading: forwarded.ai.removeKey(DEVELOPER.id, key.keyId)
		})
		assert.deepStrictEqual([revoked.status, revoked.sent.length], [402, 0])
	}, Effect.scoped)
)

it.effect(
	'keys that cannot be read send nothing and fail as an outage',
	Effect.fnUntraced(function* () {
		const forwarded = yield* forwarding
		yield* forwarded.breakStore
		const failed = yield* Effect.flip(forwarded.call('anthropic/v1/messages', {body: TO_CLAUDE}))
		assert.deepStrictEqual([failed.reason, MutableRef.get(forwarded.sent)], ['Unavailable', []])
	}, Effect.scoped)
)
