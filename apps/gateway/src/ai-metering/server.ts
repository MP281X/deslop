import {Context, Effect, Function, Layer, Option, Schema, Stream, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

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
import {SpendBucket, spendWindow} from './report.ts'

import type {AiKeyIdentity} from '#ai-proxy/contract.ts'
import {UsageRange} from '#usage/contract.ts'
import type {SpendRange} from '#usage/contract.ts'
import {shareUsageWindows, usageWindow} from '#usage/window.ts'

// AiProxy's migrations (ai_migrations) own the AI tables.

type UsageScope = {readonly id: UserId; readonly period: SpendRange}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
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
			Request: Schema.Struct({owner: AiCall.fields.owner, span: UsageRange}),
			Result: SpendBucket,
			execute: query => sql`
				SELECT at - at % ${query.span.size} AS at, app, model, provider, ${sums}
				FROM ${sql(AiCall.table)}
				WHERE owner = ${query.owner} AND at >= ${query.span.from} AND at < ${query.span.to}
				GROUP BY 1, app, model, provider ORDER BY 1, app, model, provider
			`
		})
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
				Reactivity.mutation({aiUsage: [key.owner]}),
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
		const report = Effect.fnUntraced(function* (id: UserId, range: UsageRange) {
			return spendWindow(range, yield* listBuckets({owner: id, span: range}))
		}, asUsageError)
		const reports = yield* shareUsageWindows((scope: UsageScope) =>
			Stream.map(
				usageWindow(scope.period, {aiUsage: [scope.id]}, range => report(scope.id, range)),
				Struct.get('report')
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
			usage: (id: UserId, period: SpendRange) =>
				Stream.withSpan(reports({id, period}), 'AiMetering.usage', {
					attributes: {period, 'rpc.stream': true, userId: id}
				})
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
