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

import {sweepDeletions, undoUntil} from '@deslop/runtime/server/deletions'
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
	keyProvider,
	keyVerdict,
	RevokedKey
} from './contract.ts'
import type {AiSetKey, KeyRevoke} from './contract.ts'
import {prepareInference} from './inference.ts'
import {migrations} from './migrations.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {RevokeId} from '#revokes/contract.ts'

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

function noKey(provider: AiProvider) {
	return AuthError.make({
		message: `No ${provider} key is saved. Nothing changed.`,
		reason: AuthReason.cases.Failed.make({})
	})
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly aiKeys: UserId
		readonly revokedKeys: never
	}
}

export class AiProxy extends Context.Service<AiProxy>()('@deslop/gateway/ai-proxy/server/AiProxy', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)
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
				sql`SELECT keyId AS id, provider, CASE WHEN length(secret) > 11 THEN last4 ELSE '' END AS last4, lastStatus
					FROM ${sql(AiKey.table)} WHERE owner = ${owner} ORDER BY provider`
		})
		const findKey = SqlSchema.findOneOption({
			Request: Schema.Struct({owner: AiKey.fields.owner, provider: AiProvider}),
			Result: AiKey,
			execute: key => sql`SELECT * FROM ${sql(AiKey.table)} WHERE owner = ${key.owner} AND provider = ${key.provider}`
		})
		const saveKey = SqlSchema.void({
			Request: AiKey.insert,
			// The key already saved keeps what its provider last said of it: pasting a refused key again does not make it work.
			execute: row => sql`
				INSERT INTO ${sql(AiKey.table)} ${sql.insert(row)}
				ON CONFLICT (owner, provider) DO UPDATE SET
					keyId = excluded.keyId, last4 = excluded.last4, lastStatus = excluded.lastStatus, secret = excluded.secret
				WHERE secret <> excluded.secret
			`
		})
		const revoked = sql(RevokedKey.table)
		yield* sweepDeletions(RevokedKey.table, {
			id: AiKeyId,
			keys: ['revokedKeys'],
			purge: (id, due) => sql`DELETE FROM ${revoked} WHERE id = ${id} AND deleteAt <= ${DateTime.toEpochMillis(due)}`
		})
		// The same transaction takes the key out of the live table and keeps it a moment for Undo.
		// Named by its id, only that key goes, never one saved in its place meanwhile.
		const revokeKey = Effect.fnUntraced(function* (owner: UserId, asked: KeyRevoke) {
			const until = DateTime.toEpochMillis(yield* undoUntil)
			if (
				Array.isReadonlyArrayEmpty(
					yield* sql`INSERT INTO ${revoked} (id, owner, provider, secret, last4, lastStatus, revokeId, deleteAt)
						SELECT keyId, owner, provider, secret, last4, lastStatus, ${asked.revoke}, ${until} FROM ${sql(AiKey.table)}
						WHERE owner = ${owner} AND provider = ${asked.provider} AND keyId = ${asked.id} RETURNING id`
				)
			) {
				// Another revoke already took it: asked for twice, neither Undo may bring it back.
				return Array.isReadonlyArrayNonEmpty(
					yield* sql`DELETE FROM ${revoked} WHERE owner = ${owner} AND provider = ${asked.provider}
						AND id = ${asked.id} AND revokeId <> ${asked.revoke} RETURNING id`
				)
			}
			yield* sql`DELETE FROM ${sql(AiKey.table)} WHERE owner = ${owner} AND provider = ${asked.provider}`
			return true
		}, sql.withTransaction)
		// A key saved for the provider since then stays: Undo never replaces it.
		const restoreRevoked = SqlSchema.findOneOption({
			Request: Schema.Struct({
				id: AiKeyId,
				now: Schema.DateTimeUtcFromMillis,
				owner: AiKey.fields.owner,
				revoke: RevokeId
			}),
			Result: Schema.Struct({id: AiKeyId}),
			execute: key => sql`INSERT INTO ${sql(AiKey.table)} (owner, provider, secret, last4, lastStatus, keyId)
				SELECT owner, provider, secret, last4, lastStatus, id FROM ${revoked}
				WHERE id = ${key.id} AND owner = ${key.owner} AND revokeId = ${key.revoke} AND deleteAt > ${key.now}
				ON CONFLICT DO NOTHING RETURNING keyId AS id`
		})
		const bringBack = Effect.fnUntraced(function* (owner: UserId, key: KeyRevoke) {
			const found = yield* restoreRevoked({id: key.id, now: yield* DateTime.now, owner, revoke: key.revoke})
			if (Option.isSome(found)) {
				yield* sql`DELETE FROM ${revoked} WHERE id = ${found.value.id}`
				return true
			}
			// Asked again for one already back, such as after an answer that was lost, there is nothing left to do.
			return Option.exists(yield* findKey({owner, provider: key.provider}), saved => saved.keyId === key.id)
		}, sql.withTransaction)
		// Only a changed status writes, and only on the key that answered, never its replacement.
		const markKey = SqlSchema.findOneOption({
			Request: Schema.Struct({...AiKeyIdentity.fields, lastStatus: AiKey.fields.lastStatus}),
			Result: Schema.Struct({provider: AiProvider}),
			execute: request => sql`
				UPDATE ${sql(AiKey.table)} SET lastStatus = ${request.lastStatus}
				WHERE owner = ${request.owner} AND provider = ${request.provider} AND keyId = ${request.keyId}
				AND lastStatus IS NOT ${request.lastStatus}
				RETURNING provider
			`
		})
		return {
			// Removes whichever key is saved for good, for an agent asked to: there is no Undo to offer it.
			forgetKey: Effect.fn('AiProxy.forgetKey')(function* (id: UserId, provider: AiProvider) {
				const gone = yield* pipe(
					sql`DELETE FROM ${sql(AiKey.table)} WHERE owner = ${id} AND provider = ${provider} RETURNING keyId`,
					Reactivity.mutation({aiKeys: [id]}),
					withReactivity,
					asAuthError
				)
				if (Array.isReadonlyArrayEmpty(gone)) return yield* noKey(provider)
			}),
			key: (id: UserId) =>
				sql.reactive({aiKeys: [id]}, asAuthError(listKeys(id))).pipe(
					// A slow reader gets only the newest list.
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.provideService(Reactivity.Reactivity, reactivity),
					Stream.withSpan('AiProxy.key', {attributes: {'rpc.stream': true, userId: id}})
				),
			// One read of the person's keys, for a tool result rather than a live page.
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
					// Key bookkeeping cannot turn an upstream action that committed into a failed forwarding request.
					const verdict = Option.getOrUndefined(keyVerdict(sent.method, answer.response.status))
					if (Predicate.isNotUndefined(verdict)) {
						yield* Effect.ignore(
							markKey({
								keyId: key.keyId,
								lastStatus: Option.some(verdict),
								owner: key.owner,
								provider: key.provider
							}).pipe(
								Effect.tap(row => {
									if (Option.isNone(row)) return Effect.void
									return reactivity.invalidate({aiKeys: [person.id]})
								}),
								asAuthError
							),
							{log: 'Warn', message: 'AI key status could not be saved'}
						)
					}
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
			removeKey: Effect.fn('AiProxy.removeKey')(function* (id: UserId, asked: KeyRevoke) {
				yield* Effect.annotateCurrentSpan('userId', id)
				if (
					!(yield* pipe(
						revokeKey(id, asked),
						Reactivity.mutation({aiKeys: [id], revokedKeys: []}),
						withReactivity,
						asAuthError
					))
				) {
					return yield* noKey(asked.provider)
				}
			}),
			restoreKey: Effect.fn('AiProxy.restoreKey')(function* (id: UserId, key: KeyRevoke) {
				yield* Effect.annotateCurrentSpan('userId', id)
				if (!(yield* pipe(bringBack(id, key), Reactivity.mutation({aiKeys: [id]}), withReactivity, asAuthError))) {
					return yield* AuthError.make({
						message: 'This key can no longer be brought back. Nothing changed.',
						reason: AuthReason.cases.Failed.make({})
					})
				}
			}),
			setKey: Effect.fn('AiProxy.setKey')(function* (id: UserId, input: AiSetKey) {
				yield* Effect.annotateCurrentSpan('userId', id)
				const keyId = AiKeyId.make(yield* random.uuidV4())
				const provider = keyProvider(Redacted.value(input.secret))
				return yield* pipe(
					// No Undo brings a key back over one saved since, nor after that one is revoked too.
					sql`DELETE FROM ${sql(RevokedKey.table)} WHERE owner = ${id} AND provider = ${provider}`,
					Effect.andThen(
						saveKey({
							keyId,
							last4: String.slice(Redacted.value(input.secret), -4),
							lastStatus: Option.none(),
							owner: id,
							provider,
							secret: input.secret
						})
					),
					sql.withTransaction,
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
