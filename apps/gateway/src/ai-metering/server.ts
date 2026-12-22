import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	MutableHashMap,
	Number,
	Option,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import type {AiApp, AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {AiCall, AiCallId} from './contract.ts'
import type {AiUsageEntry, SpendSource} from './contract.ts'
import {observation} from './observation.ts'
import {PersonBucket, SpendBucket, spendWindow} from './report.ts'
import type {SpendRead} from './report.ts'

import type {AiKeyIdentity} from '#ai-proxy/contract.ts'
import {UsageRange} from '#usage/contract.ts'
import type {SpendRange} from '#usage/contract.ts'
import {shareUsageWindows, usageWindow} from '#usage/window.ts'

// AiProxy's migrations (ai_migrations) own the AI tables.

// Whose calls a report sums: one person's, or everyone's, which only an admin reads.
export const EVERYONE = 'everyone'
export type UsageOwner = UserId | typeof EVERYONE
type UsageScope = {readonly id: UsageOwner; readonly period: SpendRange}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		// An admin's report of everyone's calls, which any call changes.
		readonly aiSpend: 'everyone'
		readonly aiUsage: UserId
	}
}

export class AiMetering extends Context.Service<AiMetering>()('@deslop/gateway/ai-metering/server/AiMetering', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)
		const random = yield* SecureRandom.SecureRandom
		const saveReceipt = SqlSchema.void({
			Request: AiCall.insert,
			execute: row => sql`
				INSERT INTO ${sql(AiCall.table)} ${sql.insert(row)}
				ON CONFLICT (id) WHERE id IS NOT NULL DO UPDATE SET
					costKnown = excluded.costKnown, costUsd = excluded.costUsd, estimated = excluded.estimated,
					model = excluded.model, spendSource = excluded.spendSource, tokens = excluded.tokens, tokensKnown = excluded.tokensKnown
			`
		})
		// A stored amount past any real one, infinity included, is left out before it can break the sum, which it leaves uncertain.
		const sums = sql.literal(`
			total(costUsd) FILTER (WHERE abs(costUsd) < 1e15) AS costUsd,
			max(spendSource IN ('byok', 'openai') OR estimated OR NOT costKnown OR abs(costUsd) >= 1e15) AS costUncertain,
			total(tokens) FILTER (WHERE abs(tokens) < 1e15) AS tokens,
			max(tokensKnown IS NOT 1 OR tokens IS NULL OR abs(tokens) >= 1e15) AS tokensUncertain
		`)
		const listBuckets = SqlSchema.findAll({
			Request: Schema.Struct({...UsageRange.fields, owner: Schema.Option(AiCall.fields.owner)}),
			Result: SpendBucket,
			execute: query => sql`
				SELECT at - at % ${query.size} AS at, app, model, provider, ${sums}
				FROM ${sql(AiCall.table)}
				WHERE ${Option.match(query.owner, {onNone: () => sql.literal('TRUE'), onSome: owner => sql`owner = ${owner}`})}
					AND at >= ${query.from} AND at < ${query.to}
				GROUP BY 1, app, model, provider ORDER BY 1, app, model, provider
			`
		})
		// The same calls by person alone, so everyone's report never holds each route once per person.
		const listPeople = SqlSchema.findAll({
			Request: UsageRange,
			Result: PersonBucket,
			execute: query => sql`
				SELECT at - at % ${query.size} AS at, owner AS person, ${sums}
				FROM ${sql(AiCall.table)} WHERE at >= ${query.from} AND at < ${query.to}
				GROUP BY 1, owner ORDER BY 1, owner
			`
		})
		// What each report in use has read so far: the span's start, and the moment from which it must read again. A call changes only the slot it was made in, so no report sums its whole span twice.
		const readings = MutableHashMap.empty<UsageScope, SpendRead & {stale: number; start: number}>()
		const reading = yield* Semaphore.make(1)
		function markStale(id: UsageOwner, at: number) {
			MutableHashMap.forEach(readings, (kept, scope) => {
				if (scope.id === id) MutableHashMap.set(readings, scope, {...kept, stale: Number.min(kept.stale, at)})
			})
		}
		const saveUsage = Effect.fnUntraced(function* (
			id: AiCallId,
			key: AiKeyIdentity,
			entry: AiUsageEntry,
			spendSource: SpendSource,
			options: {readonly finalUsage: boolean}
		) {
			const tokens = Option.liftPredicate(
				entry.inputTokens + entry.outputTokens + entry.cacheReadTokens + entry.cacheWriteTokens,
				value =>
					(entry.inputReported || entry.outputReported || value > 0) && Schema.is(Schema.Int)(value) && value >= 0
			)
			yield* pipe(
				saveReceipt({
					app: entry.app,
					at: entry.at,
					costKnown: options.finalUsage && entry.costSource !== 'unknown',
					costUsd: Option.getOrElse(entry.costUsd, Function.constant(0)),
					estimated: entry.estimated,
					id: Option.some(id),
					keyId: Option.some(key.keyId),
					// Keep model identifiers, never free-form text or key-shaped values.
					model: Option.filter(entry.model, model =>
						Option.isSome(String.match(String.toLowerCase(model), /^(?!(?:sk-|oc_sk_))[a-z0-9][a-z0-9._:/-]{0,255}$/u))
					),
					owner: key.owner,
					provider: Option.some(key.provider),
					spendSource,
					tokens,
					tokensKnown: Option.some(
						Option.isSome(tokens) && options.finalUsage && entry.inputReported && entry.outputReported
					)
				}),
				Effect.tap(() => {
					markStale(key.owner, DateTime.toEpochMillis(entry.at))
					markStale(EVERYONE, DateTime.toEpochMillis(entry.at))
					return Effect.void
				}),
				Reactivity.mutation({aiSpend: ['everyone'], aiUsage: [key.owner]}),
				withReactivity
			)
		})
		const asUsageError = Effect.mapError((cause: Schema.SchemaError | SqlError.SqlError) =>
			AuthError.make({
				cause: Option.some(cause),
				message: 'AI usage storage failed',
				reason: AuthReason.cases.Unavailable.make({})
			})
		)
		const report = Effect.fnUntraced(
			function* (scope: UsageScope, range: UsageRange) {
				const kept = pipe(
					readings,
					MutableHashMap.get(scope),
					Option.getOrElse(() => ({
						people: Array.empty<PersonBucket>(),
						routes: Array.empty<SpendBucket>(),
						stale: 0,
						start: 0
					}))
				)
				const start = DateTime.toEpochMillis(range.from)
				const end = DateTime.toEpochMillis(range.to)
				const size = Duration.toMillis(range.size)
				// A clock set back moves the span over slots already let go, so it is read whole.
				const from =
					start < kept.start
						? start
						: Number.clamp(Math.floor(kept.stale / size) * size, {maximum: end, minimum: start})
				// Marked read before it is read, so a call saved meanwhile marks its slot again.
				MutableHashMap.set(readings, scope, {...kept, stale: end, start})
				const span = {from: DateTime.makeUnsafe(from), size: range.size, to: range.to}
				const owner = Option.liftPredicate(scope.id, (id): id is UserId => id !== EVERYONE)
				// One transaction, so the people and the total beside them come from the same calls.
				const found = yield* sql.withTransaction(
					Effect.all(
						{
							people: Option.isNone(owner)
								? listPeople(UsageRange.make(span))
								: Effect.succeed(Array.empty<PersonBucket>()),
							routes: listBuckets({...span, owner})
						},
						{concurrency: 1}
					)
				)
				function whole<Bucket extends {readonly at: number}>(old: readonly Bucket[], read: readonly Bucket[]) {
					return [...Array.filter(old, bucket => bucket.at >= start && bucket.at < from), ...read]
				}
				const read = {people: whole(kept.people, found.people), routes: whole(kept.routes, found.routes)}
				MutableHashMap.modify(readings, scope, marked => ({...marked, ...read}))
				return spendWindow(range, read)
			},
			// A read that fails or is cancelled at any point forgets what it marked, and the next one reads the whole span.
			(effect, scope) =>
				Effect.onError(effect, () => {
					MutableHashMap.remove(readings, scope)
					return Effect.void
				}),
			Semaphore.withPermits(reading, 1),
			asUsageError
		)
		const reports = yield* shareUsageWindows((scope: UsageScope) =>
			Effect.as(
				Effect.addFinalizer(() => {
					MutableHashMap.remove(readings, scope)
					return Effect.void
				}),
				Stream.map(
					usageWindow(scope.period, scope.id === EVERYONE ? {aiSpend: [EVERYONE]} : {aiUsage: [scope.id]}, range =>
						report(scope, range)
					),
					Struct.get('report')
				)
			)
		)
		return {
			// `accepted`: the provider took the request (2xx), so a direct key's payer is known even if its usage never arrives.
			observe: Effect.fn('AiMetering.observe')(function* (
				key: AiKeyIdentity,
				request: {app: Option.Option<AiApp>; at: DateTime.Utc; model: Option.Option<AiModelId>},
				response: {accepted: boolean; sse: boolean}
			) {
				const id = AiCallId.make(yield* random.uuidV4())
				return yield* observation(key.provider, request, response, (entry, payer, final) =>
					saveUsage(id, key, entry, payer, {finalUsage: final})
				)
			}, Effect.uninterruptible),
			// One person's calls, or everyone's for an admin.
			usage: (id: UsageOwner, period: SpendRange) =>
				Stream.withSpan(reports({id, period}), 'AiMetering.usage', {
					attributes: {period, 'rpc.stream': true, userId: id}
				})
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
