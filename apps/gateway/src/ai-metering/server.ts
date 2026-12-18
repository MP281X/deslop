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

// Whose calls a report sums: one person's, or everyone's, which only an admin reads.
export const EVERYONE = 'everyone'
export type UsageOwner = UserId | typeof EVERYONE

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
		// One read per report: the totals are summed from these buckets, so the figure and its chart always agree. Each bucket says whose calls it holds: one owner's, or everyone's for an admin.
		const listBuckets = SqlSchema.findAll({
			Request: Schema.Struct({...UsageRange.fields, owner: Schema.OptionFromNullOr(AiCall.fields.owner)}),
			Result: AiUsageBucket,
			execute: query => sql`
				SELECT at - at % ${query.size} AS at, owner, spendSource, provider, app, model,
					total(costUsd) AS costUsd, sum(1 - costKnown) AS unknownCostCalls, sum(estimated) AS estimatedCalls,
					sum(tokens) AS tokens, sum(1 - coalesce(tokensKnown, 0)) AS unknownTokenRows
				FROM ${sql(AiCall.table)}
				WHERE (${query.owner} IS NULL OR owner = ${query.owner}) AND at >= ${query.from} AND at < ${query.to}
				GROUP BY 1, owner, spendSource, provider, app, model ORDER BY 1, owner, spendSource, provider, app, model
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
		const report = Effect.fnUntraced(function* (owner: Option.Option<UserId>, range: UsageRange) {
			return AiUsageReport.make({series: yield* listBuckets({from: range.from, owner, size: range.size, to: range.to})})
		}, asUsageError)
		const reports = yield* shareUsageWindows((scope: {readonly id: UsageOwner; readonly period: TimeFrame}) =>
			pipe(
				scope.id,
				Option.liftPredicate((id): id is UserId => id !== EVERYONE),
				Option.match({
					onNone: () => usageWindow(scope.period, {aiSpend: [EVERYONE]}, range => report(Option.none(), range)),
					onSome: id => usageWindow(scope.period, {aiUsage: [id]}, range => report(Option.some(id), range))
				}),
				Stream.map(window => AiUsageWindow.make(window))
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
			usage: (id: UsageOwner, period: TimeFrame) =>
				Stream.withSpan(reports({id, period}), 'AiMetering.usage', {
					attributes: {period, 'rpc.stream': true, userId: id}
				})
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
