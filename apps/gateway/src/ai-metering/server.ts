import type {DateTime} from 'effect'
import {Context, Effect, Function, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import type {AiApp, AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {AiCall, AiCallId, AiUsageBucket, AiUsageReport, AiUsageWindow} from './contract.ts'
import type {AiUsageEntry, SpendSource} from './contract.ts'
import {observation} from './observation.ts'

import type {AiKeyIdentity} from '#ai-proxy/contract.ts'
import {UsageRange} from '#usage/contract.ts'
import {shareUsageWindows, usageWindow} from '#usage/window.ts'

// AiProxy's migrations (ai_migrations) own the AI tables.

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
		// One read per report: the totals are summed from these buckets, so the figure and its sparkline always agree.
		const listBuckets = SqlSchema.findAll({
			Request: Schema.Struct({...UsageRange.fields, owner: AiCall.fields.owner}),
			Result: AiUsageBucket,
			execute: query => sql`
				SELECT at - at % ${query.size} AS at, spendSource, provider, app, model,
					total(costUsd) AS costUsd, sum(1 - costKnown) AS unknownCostCalls, sum(estimated) AS estimatedCalls,
					sum(tokens) AS tokens, sum(1 - coalesce(tokensKnown, 0)) AS unknownTokenRows
				FROM ${sql(AiCall.table)} WHERE owner = ${query.owner} AND at >= ${query.from} AND at < ${query.to}
				GROUP BY 1, spendSource, provider, app, model ORDER BY 1, spendSource, provider, app, model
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
		const report = Effect.fnUntraced(function* (owner: UserId, range: UsageRange) {
			return AiUsageReport.make({series: yield* listBuckets({from: range.from, owner, size: range.size, to: range.to})})
		}, asUsageError)
		const reports = yield* shareUsageWindows((scope: {readonly id: UserId; readonly period: TimeFrame}) =>
			Stream.map(
				usageWindow(scope.period, {aiUsage: [scope.id]}, range => report(scope.id, range)),
				window => AiUsageWindow.make(window)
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
			usage: (id: UserId, period: TimeFrame) =>
				Stream.withSpan(reports({id, period}), 'AiMetering.usage', {
					attributes: {period, 'rpc.stream': true, userId: id}
				})
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
