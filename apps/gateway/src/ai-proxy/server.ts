import {
	Array,
	Boolean,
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
	Option,
	Predicate,
	Redacted,
	Result,
	Schema,
	Semaphore,
	Stream,
	String,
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
import {Reactivity} from 'effect/reactivity'
import {Model} from 'effect/schema'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {Auth} from '@deslop/runtime/server/auth'
import {AI_APP_HEADER, AiApp} from '@deslop/runtime/shared/ai'
import {AuthError, failureOptions} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {admit} from './admission.ts'
import {AiKey, AiKeyEntry, AiKeyIdentity, AiProvider, AiRefusalError, JsonBody, keyProvider} from './contract.ts'
import type {AiSetKey} from './contract.ts'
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
type BodyOutcome = typeof BodyOutcome.Type
const BodyOutcome = Schema.Literals(['complete', 'cancelled', 'failed', 'not_streamed'])

function kept(headers: Headers.Headers, names: HashSet.HashSet<string>, prefixes: readonly string[]) {
	return Headers.removeMany(
		headers,
		Array.filter(
			// oxlint-disable-next-line effecttsgo/prefer-effect-record -- Headers carries symbol-keyed members Record.keys does not accept; only its header names are read.
			Object.keys(headers),
			name => !HashSet.has(names, name) && !Array.some(prefixes, prefix => String.startsWith(name, prefix))
		)
	)
}

function failure(message: string, status: number) {
	return HttpServerResponse.jsonUnsafe({error: {message}}, {status})
}

// fallow-ignore-next-line unused-export -- The latency tests drive the body stream without an HTTP server.
export const observedAnswer = Effect.fnUntraced(function* <E>(
	stream: Stream.Stream<Uint8Array, E>,
	save: Effect.Effect<void>,
	provider: AiProvider,
	head: boolean,
	options: {headers: Headers.Headers; status: number}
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
		pipe(
			stream,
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
		if (HttpServerResponse.omitsBody(response, head)) return end('not_streamed')
		return end('cancelled')
	})
	return response
}, Effect.uninterruptible)

const asAuthError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	AuthError.make({cause, error: 'temporarily_unavailable', message: 'AI Gateway storage failed'})
)

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly aiKeys: UserId
	}
}

export class AiProxy extends Context.Service<AiProxy>()('@deslop/gateway/ai-proxy/server/AiProxy', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const reactivity = yield* Reactivity.Reactivity
		const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)
		const auth = yield* Auth
		const random = yield* SecureRandom.SecureRandom
		// Each exchange belongs to its request's scope, so a caller that leaves before reading the answer aborts it too; a redirect is never followed past the provider, and Gateway's trace ids stay here.
		const client = pipe(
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
				sql`SELECT addedAt, provider, last4, lastStatus FROM ${sql(AiKey.table)} WHERE owner = ${owner} ORDER BY provider`
		})
		const findKey = SqlSchema.findOneOption({
			Request: Schema.Struct({owner: AiKey.fields.owner, provider: AiProvider}),
			Result: AiKey,
			execute: key => sql`SELECT * FROM ${sql(AiKey.table)} WHERE owner = ${key.owner} AND provider = ${key.provider}`
		})
		const saveKey = SqlSchema.void({
			Request: AiKey.insert,
			execute: row => sql`INSERT OR REPLACE INTO ${sql(AiKey.table)} ${sql.insert(row)}`
		})
		const deleteKey = SqlSchema.findOneOption({
			Request: Schema.Struct({owner: AiKey.fields.owner, provider: AiProvider}),
			Result: Schema.Struct({provider: AiProvider}),
			execute: key =>
				sql`DELETE FROM ${sql(AiKey.table)} WHERE owner = ${key.owner} AND provider = ${key.provider} RETURNING provider`
		})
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
			key: (id: UserId) =>
				pipe(
					sql.reactive({aiKeys: [id]}, asAuthError(listKeys(id))),
					// A slow reader gets only the newest list.
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.provideService(Reactivity.Reactivity, reactivity),
					Stream.withSpan('AiProxy.key', {attributes: {'rpc.stream': true, userId: id}})
				),
			proxy: Effect.fn('AiProxy.proxy')(
				function* (rest: string) {
					const request = yield* HttpServerRequest.HttpServerRequest
					const now = yield* DateTime.now
					const person = yield* Effect.result(auth.user(request.headers))
					if (Result.isFailure(person)) {
						return HttpServerResponse.jsonUnsafe(
							{error: {message: 'AI access could not be verified. Check your sign-in or try again shortly.'}},
							failureOptions(person.failure, 401)
						)
					}
					const provider = pipe(
						rest,
						Match.value,
						Match.when(String.startsWith('anthropic/'), Function.constant('anthropic' as const)),
						Match.when(String.startsWith('openai/'), Function.constant('openai' as const)),
						Match.orElse(Function.constant('opencode' as const))
					)
					const foundKey = Option.getOrUndefined(yield* asAuthError(findKey({owner: person.success.id, provider})))
					if (foundKey === undefined) {
						return failure(
							`Save your ${{anthropic: 'Anthropic API', openai: 'OpenAI API', opencode: 'OpenCode service account'}[provider]} key in Gateway`,
							402
						)
					}
					const key = AiKeyIdentity.make({keyId: foundKey.keyId, owner: foundKey.owner, provider: foundKey.provider})
					yield* admit(admission)
					const sent = yield* prepareInference(request, rest)
					const forwarded = kept(request.headers, REQUEST_HEADERS, REQUEST_PREFIXES[provider])
					const response = yield* pipe(
						HttpClientRequest.make(sent.method)(sent.url, {
							headers: Boolean.match(provider === 'anthropic', {
								onFalse: () => Headers.set(forwarded, 'authorization', `Bearer ${Redacted.value(foundKey.secret)}`),
								onTrue: () => Headers.set(forwarded, 'x-api-key', Redacted.value(foundKey.secret))
							})
						}),
						outgoing =>
							Option.match(sent.body, {
								onNone: () => Effect.succeed(outgoing),
								onSome: body => HttpClientRequest.schemaBodyJson(JsonBody)(body)(outgoing)
							}),
						Effect.flatMap(outgoing => client.execute(outgoing)),
						Effect.timeout(ANSWER_DEADLINE),
						Effect.catchTags({
							HttpClientError: () =>
								AiRefusalError.make({message: 'The AI provider could not be reached', status: 502}),
							TimeoutError: () => AiRefusalError.make({message: 'The AI provider did not answer in time', status: 504})
						}),
						Effect.tap(answer => Effect.annotateCurrentSpan({status: answer.status})),
						Effect.withSpan('AiProxy.headers', {attributes: {provider}})
					)
					// Key bookkeeping cannot turn an upstream action that committed into a failed forwarding request.
					yield* Effect.ignore(
						pipe(
							markKey({...key, lastStatus: Option.some(response.status)}),
							Effect.tap(row => {
								if (Option.isNone(row)) return Effect.void
								return reactivity.invalidate({aiKeys: [person.success.id]})
							}),
							asAuthError
						),
						{log: 'Warn', message: 'AI key status could not be saved'}
					)
					const meter = yield* metering.observe(
						key,
						{app: Schema.decodeUnknownOption(AiApp)(request.headers[AI_APP_HEADER]), at: now, model: sent.model},
						{
							accepted: response.status >= 200 && response.status < 300,
							sse: Option.exists(
								Option.fromUndefinedOr(response.headers['content-type']),
								String.includes('text/event-stream')
							)
						}
					)
					return yield* observedAnswer(
						pipe(
							response.stream,
							Stream.timeoutOrElse({
								duration: ANSWER_DEADLINE,
								orElse: () => Stream.fail(new Cause.TimeoutError('The AI provider stopped answering'))
							}),
							Stream.tap(meter.write)
						),
						meter.save,
						provider,
						sent.method === 'HEAD',
						{headers: kept(response.headers, RESPONSE_HEADERS, RESPONSE_PREFIXES), status: response.status}
					)
				},
				Effect.catchTag('AiRefusalError', refusal => Effect.succeed(failure(refusal.message, refusal.status)))
			),
			removeKey: Effect.fn('AiProxy.removeKey')(function* (id: UserId, provider: AiProvider) {
				yield* Effect.annotateCurrentSpan('userId', id)
				if (
					Option.isNone(
						yield* pipe(
							deleteKey({owner: id, provider}),
							Reactivity.mutation({aiKeys: [id]}),
							withReactivity,
							asAuthError
						)
					)
				) {
					return yield* AuthError.make({message: `No ${provider} key is saved. Nothing changed.`})
				}
			}),
			setKey: Effect.fn('AiProxy.setKey')(function* (id: UserId, input: AiSetKey) {
				yield* Effect.annotateCurrentSpan('userId', id)
				return yield* pipe(
					saveKey({
						addedAt: Model.Override(yield* DateTime.now),
						keyId: yield* random.uuidV4(),
						last4: String.slice(Redacted.value(input.secret), -4),
						lastStatus: Option.none(),
						owner: id,
						provider: keyProvider(Redacted.value(input.secret)),
						secret: input.secret
					}),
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
	static readonly layer = pipe(
		Layer.effect(AiProxy, AiProxy.make),
		Layer.provideMerge(AiMetering.layer),
		Layer.provide(AiProxy.migrations)
	)
}
