import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Option,
	Predicate,
	Redacted,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {Exit} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {FetchHttpClient, HttpClient, HttpClientRequest, HttpServerRequest, HttpServerResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import {AI_APP_HEADER, AiApp} from '@deslop/runtime/shared/ai'
import {AuthError} from '@deslop/runtime/shared/auth'
import type {User, UserId} from '@deslop/runtime/shared/auth'
import {answered, withOutcome} from '@deslop/runtime/shared/spans'

import {AiKey, AiKeyEntry, AiKeyId, AiProvider, PROVIDERS, REFUSED, keyProvider, keyVerdict} from './contract.ts'
import type {AiKeyIdentity} from './contract.ts'
import {migrations} from './migrations.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {UNKNOWN, useOf} from '#ai-metering/usage.ts'

// The two calls the apps make, each to its own provider: Claude's messages, and Gemini through OpenCode for what a video says. Nothing else leaves with a key.
const CALLS = [
	{
		path: /^anthropic\/(?<rest>v1\/messages(?:\?beta=true)?)$/u,
		provider: 'anthropic',
		url: 'https://api.anthropic.com/$<rest>'
	},
	{
		path: /^(?<rest>google\/v1beta\/models\/gemini-[\w.-]+:generateContent)$/u,
		provider: 'opencode',
		url: 'https://opencode.ai/inference/$<rest>'
	}
] as const
// The only headers a provider is sent and a caller hears, besides the key: never cookies, trace ids or who asks.
const SENT = ['accept', 'content-type', 'anthropic-version', 'anthropic-beta', 'user-agent']
const HEARD = ['content-type', 'request-id', 'retry-after']
// A provider gets this long to answer.
const ANSWER_DEADLINE = Duration.minutes(10)

function failure(message: string, status: number) {
	return HttpServerResponse.jsonUnsafe({error: {message}}, {status})
}

const asAuthError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	AuthError.make({cause: Option.some(cause), message: 'AI Gateway storage failed', reason: 'Unavailable'})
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
		// Each exchange belongs to its request's scope, so a caller that leaves aborts it too; a redirect is never followed past the provider. Untraced, so Gateway's trace ids stay here and the caller alone says whether what the provider refused is a failure.
		const client = pipe(
			// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- an abandoned call must abort its exchange, which the caller's request bounds
			yield* HttpClient.HttpClient,
			HttpClient.withScope,
			HttpClient.transformResponse(Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'error'})),
			HttpClient.transformResponse(Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue))
		)
		const metering = yield* AiMetering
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
				...Struct.pick(AiKey.fields, ['keyId', 'owner', 'provider']),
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
		const mark = Effect.fn('AiProxy.mark')(function* (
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
		// Once Anthropic starts a successful answer the call counts, also when the answer never arrives whole or nobody waits for it; OpenCode's counts once its answer says who pays.
		const count = Effect.fnUntraced(function* <E>(
			key: AiKeyIdentity,
			app: Option.Option<AiApp>,
			at: DateTime.Utc,
			answer: Exit.Exit<string, E>
		) {
			const use = yield* answer.pipe(
				Effect.flatMap(text => useOf(key.provider, text)),
				Effect.catchCause(() =>
					Effect.as(
						Effect.logWarning('AI usage could not be read'),
						key.provider === 'anthropic' ? Option.some(UNKNOWN) : Option.none()
					)
				)
			)
			if (Option.isNone(use)) return
			yield* metering.record({...use.value, app, at, owner: key.owner, provider: Option.some(key.provider)})
		})
		return {
			// One read of the person's keys.
			keys: Effect.fn('AiProxy.keys')((id: UserId) => asAuthError(listKeys(id))),
			mark,
			proxy: Effect.fn('AiProxy.proxy')(
				function* (person: User, rest: string) {
					const request = yield* HttpServerRequest.HttpServerRequest
					const at = yield* DateTime.now
					const app = Schema.decodeUnknownOption(AiApp)(request.headers[AI_APP_HEADER])
					yield* Effect.annotateCurrentSpan({app: Option.getOrElse(app, Function.constant('unknown'))})
					const call = Option.getOrUndefined(
						Array.findFirst(CALLS, known => Option.isSome(String.match(rest, known.path)))
					)
					if (request.method !== 'POST' || Predicate.isUndefined(call)) return failure('Unknown AI call', 404)
					// What another site's page could send without asking first is refused, as every app sends JSON.
					if (!String.startsWith(request.headers['content-type'] ?? '', 'application/json')) {
						return failure('Send the body as JSON', 415)
					}
					const body = new Uint8Array(yield* request.arrayBuffer)
					// Read once the whole upload is in, so a key deleted meanwhile never starts a call.
					const key = Option.getOrUndefined(yield* asAuthError(findKey({owner: person.id, provider: call.provider})))
					if (Predicate.isUndefined(key)) {
						return failure(`Save your ${PROVIDERS[call.provider].name} key in Gateway`, 402)
					}
					const secret = Redacted.value(key.secret)
					const answer = yield* pipe(
						HttpClientRequest.post(String.replace(rest, call.path, call.url), {
							headers: {
								...Struct.pick(request.headers, SENT),
								...(call.provider === 'anthropic' ? {'x-api-key': secret} : {authorization: `Bearer ${secret}`})
							}
						}),
						HttpClientRequest.bodyUint8Array(body, 'application/json'),
						client.execute,
						Effect.timeout(ANSWER_DEADLINE),
						Effect.tap(received => Effect.annotateCurrentSpan({status: received.status})),
						withOutcome,
						Effect.withSpan('AiProxy.headers', {attributes: {provider: call.provider}})
					)
					yield* mark(key, at, keyVerdict(answer.status))
					const text = yield* pipe(
						answer.text,
						Effect.timeout(ANSWER_DEADLINE),
						Effect.onExit(exit => {
							if (answer.status < 200 || answer.status >= 300) return Effect.void
							return count(key, app, at, exit)
						})
					)
					return HttpServerResponse.text(text, {headers: Struct.pick(answer.headers, HEARD), status: answer.status})
				},
				Effect.scoped,
				Effect.catchTags({
					HttpClientError: () =>
						Effect.succeed(failure('The AI provider did not respond. The request may have run.', 502)),
					HttpServerError: () =>
						Effect.succeed(failure('The upload is too large or broke off. No request was sent.', 400)),
					TimeoutError: () => Effect.succeed(failure('The AI provider timed out. The request may have run.', 504))
				})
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
					return yield* answered(
						AuthError.make({message: 'This key was already deleted or replaced.', reason: 'Invalid'})
					)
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
	static readonly migrations = layerMigrations('ai_migrations', migrations)
	static readonly layer = Layer.effect(AiProxy, AiProxy.make).pipe(
		Layer.provideMerge(AiMetering.layer),
		Layer.provide(AiProxy.migrations)
	)
}
