import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ByteSize,
	Context,
	DateTime,
	Duration,
	Effect,
	Fiber,
	Layer,
	MutableRef,
	Number,
	Option,
	Predicate,
	Record,
	Redacted,
	Ref,
	Schema,
	Stream,
	String,
	Struct,
	Tracer,
	pipe
} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- what leaves the proxy is judged by the request that came in.
import {
	FetchHttpClient,
	Headers,
	HttpClient,
	HttpClientError,
	HttpClientRequest,
	HttpClientResponse,
	HttpIncomingMessage,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'
import {TestClock} from 'effect/testing'

import {layerMemoryStore} from '@deslop/runtime/server/store'
import {DEVELOPER, SESSION_COOKIE, User, UserId} from '@deslop/runtime/shared/auth'
import type {AuthError} from '@deslop/runtime/shared/auth'

import {AiKeyIdentity, keyVerdict} from './contract.ts'
import type {AiKeyId} from './contract.ts'
import {AiProxy, observedAnswer, providerAnswer} from './server.ts'

const TO_CLAUDE = {messages: [], model: 'claude-opus-5-6'}
const SOMEBODY = User.make({id: UserId.make('github:2'), name: 'somebody'})

it.effect(
	'ends each upstream body once for completion, cancellation, failure or a skipped body',
	Effect.fnUntraced(function* () {
		const spans = MutableRef.make(Array.empty<Tracer.Span>())
		const tracer = Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				MutableRef.update(spans, Array.append(span))
				return span
			}
		})
		const saves = yield* Ref.make(0)
		const pulls = yield* Ref.make(0)
		const chunk = new Uint8Array([1])
		const source = Ref.update(pulls, Number.increment).pipe(Effect.as(chunk), Stream.fromEffect)
		const answer = Effect.fnUntraced(function* <E>(
			stream: Stream.Stream<Uint8Array, E>,
			options: {readonly head: boolean}
		) {
			const response = yield* observedAnswer(stream, Ref.update(saves, Number.increment), 'openai', {
				head: options.head,
				headers: Headers.empty,
				status: 200
			})
			if (!Predicate.isTagged(response.body, 'Stream')) return yield* Effect.fail('Expected a streamed answer')
			return Stream.orDie(response.body.stream)
		})
		yield* Effect.provideService(
			Effect.gen(function* () {
				yield* Effect.scoped(Effect.flatMap(answer(source, {head: false}), Stream.runDrain))
				yield* Effect.scoped(
					Effect.flatMap(answer(Stream.concat(source, source), {head: false}), stream =>
						Stream.runDrain(Stream.take(stream, 1))
					)
				)
				yield* Effect.scoped(
					answer(Stream.concat(source, Stream.fail('private upstream error')), {head: false}).pipe(
						Effect.flatMap(Stream.runDrain),
						Effect.exit
					)
				)
				yield* Effect.scoped(Effect.asVoid(answer(source, {head: true})))
			}),
			Tracer.Tracer,
			tracer
		)
		assert.deepStrictEqual(
			Array.map(MutableRef.get(spans), span => [span.name, span.attributes.get('outcome'), span.status._tag]),
			[
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'complete', 'Ended'],
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'cancelled', 'Ended'],
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'failed', 'Ended'],
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'not_streamed', 'Ended']
			]
		)
		assert.strictEqual(yield* Ref.get(pulls), 3)
		assert.strictEqual(yield* Ref.get(saves), 3)
	})
)

it.effect(
	'a provider that never answers is refused by Gateway, apart from a 504 the provider sent',
	Effect.fnUntraced(function* () {
		const request = HttpClientRequest.post('https://provider.example.test/v1/responses')
		// A provider's own 504 is its answer, passed on as it came.
		assert.deepStrictEqual(yield* providerAnswer(Effect.succeed({status: 504})), {status: 504})
		const silent = yield* Effect.forkChild(Effect.flip(providerAnswer(Effect.never)), {startImmediately: true})
		yield* TestClock.adjust(Duration.minutes(10))
		assert.strictEqual((yield* Fiber.join(silent)).status, 504)
		const unreachable = yield* pipe(
			new HttpClientError.HttpClientError({reason: new HttpClientError.TransportError({request})}),
			Effect.fail,
			providerAnswer,
			Effect.flip
		)
		assert.strictEqual(unreachable.status, 502)
	})
)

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
			yield* Effect.flip(ai.removeKey(UserId.make('github:2'), first.id))
			assert.deepStrictEqual(yield* ai.keys(owner), [first])

			yield* save('sk-ant-second-00000002222')
			yield* Effect.flip(ai.removeKey(owner, first.id))
			const [second] = yield* ai.keys(owner)
			if (Predicate.isUndefined(second)) return assert.fail('Expected the key saved since')
			assert.strictEqual(second.last4, '2222')
			yield* save('oc_sk_other_00000004444')
			yield* ai.removeKey(owner, second.id)
			assert.deepStrictEqual(Array.map(yield* ai.keys(owner), Struct.get('last4')), ['4444'])

			// Refused calls add up from the first until one is accepted, never on a key saved since; a 403 is about what was asked.
			yield* save('sk-ant-third-000000003333')
			const [third] = yield* ai.keys(owner)
			if (Predicate.isUndefined(third)) return assert.fail('Expected the third key')
			const answers = Effect.fnUntraced(function* (id: AiKeyId, statuses: readonly number[]) {
				for (const status of statuses) {
					yield* ai.answered(
						AiKeyIdentity.make({keyId: id, owner, provider: 'anthropic'}),
						yield* DateTime.now,
						keyVerdict('POST', status)
					)
					yield* TestClock.adjust('1 hour')
				}
				const [key] = yield* ai.keys(owner)
				return [key?.refusedCalls, key?.refusedSince]
			})
			assert.deepStrictEqual(yield* answers(second.id, [401]), [0, Option.none()])
			assert.deepStrictEqual(yield* answers(third.id, [401, 500, 403, 401]), [
				2,
				Option.some(DateTime.makeUnsafe(3_600_000))
			])
			assert.deepStrictEqual(yield* answers(third.id, [200]), [0, Option.none()])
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
	const ai = Context.get(
		yield* Layer.build(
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
										HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({}, {headers: {'set-cookie': 'a=b'}}))
									)
								)
							})
						)
					)
				)
			)
		),
		AiProxy
	)
	for (const secret of ['sk-ant-own-00000000', 'sk-own-000000000000', 'oc_sk_own_00000000']) {
		yield* ai.setKey(DEVELOPER.id, Redacted.make(secret))
	}
	return {
		ai,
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
			return {headers: answer.headers, sent: MutableRef.get(sent), status: answer.status}
		})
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
			['openai', undefined],
			['opencode', undefined],
			['anthropic', undefined]
		])
		assert.deepStrictEqual((yield* forwarded.call('v1/chat/completions', {body: {model: 'glm-5'}})).sent, [
			{
				headers: {'anthropic-version': '2023-06-01', authorization: 'Bearer oc_sk_own_00000000'},
				redirect: 'error',
				url: 'https://opencode.ai/inference/v1/chat/completions'
			}
		])
		assert.deepStrictEqual((yield* forwarded.call('openai/v1/responses', {body: {model: 'gpt-6.3'}})).sent, [
			{
				headers: {authorization: 'Bearer sk-own-000000000000'},
				redirect: 'error',
				url: 'https://api.openai.com/v1/responses'
			}
		])
	}, Effect.scoped)
)

it.effect(
	'nothing is sent for a call the policy refuses, or for someone without a key',
	Effect.fnUntraced(function* () {
		const forwarded = yield* forwarding
		const refused = [
			// Claude is billed to the Anthropic key alone, however the call names it.
			['v1/messages', TO_CLAUDE, 403],
			['v1/messages', {model: 'anthropic/Claude-opus-5-6'}, 403],
			['v1/models/claude-opus-5-6', undefined, 403],
			['v1/models/%2563laude-opus-5-6', undefined, 403],
			// Nor does a path climb to another of a provider's addresses with the key.
			['anthropic/v1/messages/../organizations', TO_CLAUDE, 400],
			['v1/%252e%252e/account', undefined, 400],
			['v1/%', undefined, 400],
			['anthropic/v1/models', undefined, 404],
			['anthropic/v1/messages/batches', TO_CLAUDE, 404],
			['openai/v1/files', {}, 404],
			['v1/messages', [TO_CLAUDE], 400]
		] as const
		for (const entry of refused) {
			const answer = yield* forwarded.call(entry[0], Predicate.isUndefined(entry[1]) ? {} : {body: entry[1]})
			assert.deepStrictEqual([answer.status, answer.sent.length], [entry[2], 0], entry[0])
		}
		const unread = yield* forwarded.call('v1/messages', {body: TO_CLAUDE, type: 'text/plain'})
		assert.deepStrictEqual([unread.status, unread.sent.length], [415, 0])
		const without = yield* forwarded.call('anthropic/v1/messages', {as: SOMEBODY, body: TO_CLAUDE})
		assert.deepStrictEqual([without.status, without.sent.length], [402, 0])
		const large = yield* Effect.provideService(
			forwarded.call('anthropic/v1/messages', {body: TO_CLAUDE}),
			HttpIncomingMessage.MaxBodySize,
			ByteSize.bytes(8)
		)
		assert.deepStrictEqual([large.status, large.sent.length], [413, 0])
		const [key] = yield* forwarded.ai.keys(DEVELOPER.id)
		if (Predicate.isUndefined(key)) return assert.fail('Expected a key')
		const revoked = yield* forwarded.call('anthropic/v1/messages', {
			body: TO_CLAUDE,
			uploading: forwarded.ai.removeKey(DEVELOPER.id, key.id)
		})
		assert.deepStrictEqual([revoked.status, revoked.sent.length], [402, 0])
	}, Effect.scoped)
)
