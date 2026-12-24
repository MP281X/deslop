import {
	Array,
	Cause,
	Clock,
	Context,
	DateTime,
	Duration,
	Effect,
	Exit,
	Function,
	HashSet,
	Layer,
	Match,
	Metric,
	Option,
	Predicate,
	Redacted,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {
	FetchHttpClient,
	Headers,
	HttpClient,
	HttpClientRequest,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'
import type {HttpClientError} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {AI_APP_HEADER, AiApp} from '@deslop/runtime/shared/ai'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import type {User, UserId} from '@deslop/runtime/shared/auth'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {admit} from './admission.ts'
import {
	AiKey,
	AiKeyEntry,
	AiKeyId,
	AiKeyIdentity,
	AiProvider,
	AiRefusalError,
	JsonBody,
	REFUSED,
	keyProvider,
	keyVerdict
} from './contract.ts'
import {prepareInference} from './inference.ts'
import {migrations} from './migrations.ts'

import {AiMetering} from '#ai-metering/server.ts'

// The headers a provider's API reads; proxy metadata, Tailscale identity, cookies and trace ids stay here.
const REQUEST_PREFIXES: Record<AiProvider, readonly string[]> = {
	anthropic: ['anthropic-'],
	openai: ['openai-'],
	opencode: ['anthropic-', 'openai-', 'x-opencode-']
}
// The headers a caller reads: the body's type, request ids, rate limits and retry hints, never cookies or caching.
const RESPONSE_PREFIXES = ['anthropic-', 'openai-', 'x-ratelimit-']
const REQUEST_HEADERS = HashSet.make('accept', 'content-type', 'idempotency-key', 'user-agent')
const RESPONSE_HEADERS = HashSet.make('content-type', 'request-id', 'retry-after', 'x-request-id')
// A provider gets this long to start answering, and then this long between chunks.
const ANSWER_DEADLINE = Duration.minutes(10)
export type BodyOutcome = typeof BodyOutcome.Type
export const BodyOutcome = Schema.Literals(['complete', 'cancelled', 'failed', 'not_streamed'])

// Inference requests a provider answered, by provider and the status it sent; a gateway-made 502 or 504 is a transport failure, counted apart.
const AI_REQUESTS = Metric.counter('gateway.ai.requests', {
	description: 'Provider inference requests by provider and status'
})

// Inference requests that got no provider answer, by provider and why: unreachable, or silent past the deadline. Their 502 and 504 are the gateway's, so they stay out of the provider-status counter.
export const AI_TRANSPORT_FAILURES = Metric.counter('gateway.ai.transport_failures', {
	description: 'Provider inference requests without a provider answer, by provider and reason'
})

export type TransportFailure = typeof TransportFailure.Type
export const TransportFailure = Schema.Literals(['timeout', 'unreachable'])

// The provider's answer once it starts, or the gateway's own refusal, counted, when it never does.
export function providerAnswer<A, R>(
	provider: AiProvider,
	exchange: Effect.Effect<A, HttpClientError.HttpClientError, R>
) {
	function unanswered(reason: TransportFailure, message: string, status: number) {
		return AI_TRANSPORT_FAILURES.pipe(
			Metric.withAttributes({provider, reason}),
			Metric.update(1),
			Effect.andThen(AiRefusalError.make({message, status}))
		)
	}
	return exchange.pipe(
		Effect.timeout(ANSWER_DEADLINE),
		Effect.catchTags({
			HttpClientError: () =>
				unanswered('unreachable', 'The AI provider did not respond. The request may have run.', 502),
			TimeoutError: () => unanswered('timeout', 'The AI provider timed out. The request may have run.', 504)
		})
	)
}

function kept(headers: Headers.Headers, names: HashSet.HashSet<string>, prefixes: readonly string[]) {
	return Headers.removeMany(
		headers,
		Array.filter(
			Struct.keys(headers),
			name => !HashSet.has(names, name) && !Array.some(prefixes, prefix => String.startsWith(name, prefix))
		)
	)
}

function failure(message: string, status: number) {
	return HttpServerResponse.jsonUnsafe({error: {message}}, {status})
}

export const observedAnswer = Effect.fn('AiProxy.observedAnswer')(function* <E>(
	stream: Stream.Stream<Uint8Array, E>,
	save: Effect.Effect<void>,
	provider: AiProvider,
	options: {head: boolean; headers: Headers.Headers; status: number}
) {
	const body = yield* Effect.makeSpan('AiProxy.body', {attributes: {provider}})
	function end(outcome: BodyOutcome) {
		return Effect.map(Clock.currentTimeNanos, time => {
			if (Predicate.isTagged(body.status, 'Ended')) return
			body.attribute('outcome', outcome)
			if (outcome === 'failed') body.end(time, Exit.fail('Upstream body failed'))
			else body.end(time, Exit.void)
		})
	}
	const response = HttpServerResponse.stream(
		stream.pipe(
			Stream.onEnd(end('complete')),
			Stream.onExit(exit => {
				if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) return end('failed')
				return end('cancelled')
			}),
			Stream.ensuring(save)
		),
		options
	)
	// With no stream pulled (HEAD, no-body status or early disconnect), only the request scope closes.
	yield* Effect.addFinalizer(() => {
		if (HttpServerResponse.omitsBody(response, options.head)) return end('not_streamed')
		return end('cancelled')
	})
	return response
}, Effect.uninterruptible)

const asAuthError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	AuthError.make({
		cause: Option.some(cause),
		message: 'AI Gateway storage failed',
		reason: AuthReason.cases.Unavailable.make({})
	})
)

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly aiKeys: UserId
	}
}

export class AiProxy extends Context.Service<AiProxy>()('@deslop/gateway/ai-proxy/server/AiProxy', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)
		const random = yield* SecureRandom.SecureRandom
		// Each exchange belongs to its request's scope, so a caller that leaves before reading the answer aborts it too; a redirect is never followed past the provider, and Gateway's trace ids stay here.
		const client = pipe(
			// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- a model's answer streams through to the caller, metered and bounded by the caller's request
			yield* HttpClient.HttpClient,
			HttpClient.withScope,
			HttpClient.transformResponse(Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'error'})),
			HttpClient.transformResponse(Effect.provideService(HttpClient.TracerPropagationEnabled, false))
		)
		const metering = yield* AiMetering
		// Calls in flight at once, each holding its body and meter; more are refused, not queued.
		const admission = yield* Semaphore.make(32)
		const listKeys = SqlSchema.findAll({
			Request: AiKey.fields.owner,
			Result: AiKeyEntry,
			execute: owner =>
				// Even a short, rejected key must hide something between the longest prefix (sk-ant-) and its suffix.
				sql`SELECT keyId AS id, provider, CASE WHEN length(secret) > 11 THEN last4 ELSE '' END AS last4, lastStatus,
						refusedCalls, refusedSince
					FROM ${sql(AiKey.table)} WHERE owner = ${owner} ORDER BY provider`
		})
		const findKey = SqlSchema.findOneOption({
			Request: Schema.Struct({owner: AiKey.fields.owner, provider: AiProvider}),
			Result: AiKey,
			execute: key => sql`SELECT * FROM ${sql(AiKey.table)} WHERE owner = ${key.owner} AND provider = ${key.provider}`
		})
		const saveKey = SqlSchema.findOneOption({
			Request: AiKey.insert,
			Result: Schema.Struct({keyId: AiKeyId}),
			// The key already saved keeps what its provider last said of it: pasting a refused key again does not make it work.
			execute: row => sql`
				INSERT INTO ${sql(AiKey.table)} ${sql.insert(row)}
				ON CONFLICT (owner, provider) DO UPDATE SET
					keyId = excluded.keyId, last4 = excluded.last4, lastStatus = excluded.lastStatus,
					refusedCalls = excluded.refusedCalls, refusedSince = excluded.refusedSince, secret = excluded.secret
				WHERE secret <> excluded.secret
				RETURNING keyId
			`
		})
		// Only a refusal or a changed status writes, and only on the key that answered, never its replacement.
		const markKey = SqlSchema.findOneOption({
			Request: Schema.Struct({
				...AiKeyIdentity.fields,
				at: Schema.DateTimeUtcFromMillis,
				lastStatus: Schema.Int,
				refused: Schema.BooleanFromBit
			}),
			Result: Schema.Struct({provider: AiProvider}),
			execute: request => sql`
				UPDATE ${sql(AiKey.table)} SET
					lastStatus = ${request.lastStatus},
					refusedCalls = iif(${request.refused}, refusedCalls + 1, 0),
					refusedSince = iif(${request.refused}, coalesce(refusedSince, ${request.at}), NULL)
				WHERE owner = ${request.owner} AND provider = ${request.provider} AND keyId = ${request.keyId}
				AND (${request.refused} OR lastStatus IS NOT ${request.lastStatus})
				RETURNING provider
			`
		})
		// What the provider's answer says of its key. Key bookkeeping cannot turn an upstream action that committed into a failed forwarding request.
		const answered = Effect.fn('AiProxy.answered')(function* (
			key: AiKeyIdentity,
			at: DateTime.Utc,
			verdict: Option.Option<number>
		) {
			const lastStatus = Option.getOrUndefined(verdict)
			if (Predicate.isUndefined(lastStatus)) return
			yield* Effect.ignore(
				markKey({
					...Struct.pick(key, ['keyId', 'owner', 'provider']),
					at,
					lastStatus,
					refused: lastStatus === REFUSED
				}).pipe(
					Effect.tap(row => {
						if (Option.isNone(row)) return Effect.void
						return Reactivity.invalidate({aiKeys: [key.owner]})
					}),
					withReactivity,
					asAuthError
				),
				{log: 'Warn', message: 'AI key status could not be saved'}
			)
		})
		return {
			answered,
			// One read of the person's keys.
			keys: Effect.fn('AiProxy.keys')((id: UserId) => asAuthError(listKeys(id))),
			proxy: Effect.fn('AiProxy.proxy')(
				function* (person: User, rest: string) {
					const request = yield* HttpServerRequest.HttpServerRequest
					const now = yield* DateTime.now
					const provider = pipe(
						rest,
						Match.value,
						Match.when(String.startsWith('anthropic/'), Function.constant('anthropic' as const)),
						Match.when(String.startsWith('openai/'), Function.constant('openai' as const)),
						Match.orElse(Function.constant('opencode' as const))
					)
					const savedKey = Effect.map(asAuthError(findKey({owner: person.id, provider})), Option.getOrUndefined)
					const missing = failure(
						`Save your ${{anthropic: 'Anthropic API', openai: 'OpenAI API', opencode: 'OpenCode service account'}[provider]} key in Gateway`,
						402
					)
					// Without a key nothing is uploaded, which would hold a place others wait for.
					if (Predicate.isUndefined(yield* savedKey)) return missing
					yield* admit(admission)
					const sent = yield* prepareInference(request, rest)
					// Read again now that the whole upload is in, so a key revoked meanwhile never starts a call.
					const foundKey = yield* savedKey
					if (Predicate.isUndefined(foundKey)) return missing
					const key = AiKeyIdentity.make({keyId: foundKey.keyId, owner: foundKey.owner, provider: foundKey.provider})
					const forwarded = kept(request.headers, REQUEST_HEADERS, REQUEST_PREFIXES[provider])
					const answer = yield* Effect.withSpan(
						withOutcome(
							pipe(
								HttpClientRequest.make(sent.method)(sent.url, {
									headers:
										provider === 'anthropic'
											? Headers.set(forwarded, 'x-api-key', Redacted.value(foundKey.secret))
											: Headers.set(forwarded, 'authorization', `Bearer ${Redacted.value(foundKey.secret)}`)
								}),
								outgoing =>
									Option.match(sent.body, {
										onNone: () => Effect.succeed(outgoing),
										onSome: body => HttpClientRequest.schemaBodyJson(JsonBody)(body)(outgoing)
									}),
								Effect.flatMap(outgoing => providerAnswer(provider, client.execute(outgoing))),
								Effect.tap(received => Effect.annotateCurrentSpan({status: received.status}))
							)
						),
						'AiProxy.headers',
						{attributes: {provider}}
					).pipe(
						Effect.interruptible,
						Effect.bindTo('response'),
						Effect.bind('meter', received =>
							metering.observe(
								key,
								{app: Schema.decodeUnknownOption(AiApp)(request.headers[AI_APP_HEADER]), at: now, model: sent.model},
								{
									accepted: received.response.status >= 200 && received.response.status < 300,
									sse: Option.exists(
										Option.fromUndefinedOr(received.response.headers['content-type']),
										String.includes('text/event-stream')
									)
								}
							)
						),
						Effect.uninterruptible
					)
					yield* Metric.update(Metric.withAttributes(AI_REQUESTS, {provider, status: `${answer.response.status}`}), 1)
					yield* answered(key, now, keyVerdict(sent.method, answer.response.status))
					return yield* observedAnswer(
						answer.response.stream.pipe(
							Stream.timeoutOrElse({
								duration: ANSWER_DEADLINE,
								orElse: () => Stream.fail(new Cause.TimeoutError('The AI provider stopped answering'))
							}),
							Stream.tap(answer.meter.write)
						),
						answer.meter.save,
						provider,
						{
							head: sent.method === 'HEAD',
							headers: kept(answer.response.headers, RESPONSE_HEADERS, RESPONSE_PREFIXES),
							status: answer.response.status
						}
					)
				},
				Effect.catchTag('AiRefusalError', refusal => Effect.succeed(failure(refusal.message, refusal.status)))
			),
			removeKey: Effect.fn('AiProxy.removeKey')(function* (id: UserId, key: AiKeyId) {
				yield* Effect.annotateCurrentSpan('userId', id)
				const gone = yield* pipe(
					sql`DELETE FROM ${sql(AiKey.table)} WHERE owner = ${id} AND keyId = ${key} RETURNING keyId`,
					Reactivity.mutation({aiKeys: [id]}),
					withReactivity,
					asAuthError
				)
				if (Array.isReadonlyArrayEmpty(gone)) {
					return yield* AuthError.make({
						message: 'This key was already deleted or replaced.',
						reason: AuthReason.cases.Failed.make({})
					})
				}
			}),
			// Whether it is another key than the one saved.
			setKey: Effect.fn('AiProxy.setKey')(function* (id: UserId, secret: AiKey['secret']) {
				yield* Effect.annotateCurrentSpan('userId', id)
				return yield* pipe(
					saveKey({
						keyId: AiKeyId.make(yield* random.uuidV4()),
						last4: String.slice(Redacted.value(secret), -4),
						lastStatus: Option.none(),
						owner: id,
						provider: keyProvider(Redacted.value(secret)),
						refusedCalls: 0,
						refusedSince: Option.none(),
						secret
					}),
					Effect.map(Option.isSome),
					Reactivity.mutation({aiKeys: [id]}),
					withReactivity,
					asAuthError
				)
			})
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'ai_migrations'})
	)
	static readonly layer = Layer.effect(AiProxy, AiProxy.make).pipe(
		Layer.provideMerge(AiMetering.layer),
		Layer.provide(AiProxy.migrations)
	)
}
