import {Context, DateTime, Effect, Function, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import type {AiApp, AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {AiCall, AiUsageBucket, AiUsageQuery, Month, MonthlyBudget, PayerBudget} from './contract.ts'
import type {AiUsageEntry, SpendSource, SetBudget} from './contract.ts'
import {observation} from './observation.ts'
import {totalsOf} from './response.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'
import type {UsageRange} from '#usage/contract.ts'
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
		const addUsage = SqlSchema.void({
			Request: AiCall.insert,
			execute: row => sql`INSERT INTO ${sql(AiCall.table)} ${sql.insert(row)}`
		})
		// One read per report: the totals are summed from these buckets, so the figure and its sparkline always agree.
		const listBuckets = SqlSchema.findAll({
			Request: AiUsageQuery,
			Result: AiUsageBucket,
			execute: query => sql`
				SELECT at - at % ${query.size} AS at, spendSource, provider, app, model,
					total(costUsd) AS costUsd, sum(1 - costKnown) AS unknownCostCalls, sum(estimated) AS estimatedCalls,
					sum(tokens) AS tokens, sum(1 - coalesce(tokensKnown, 0)) AS unknownTokenRows
				FROM ${sql(AiCall.table)} WHERE owner = ${query.owner} AND at >= ${query.from} AND at < ${query.to}
				GROUP BY 1, spendSource, provider, app, model ORDER BY 1, spendSource, provider, app, model
			`
		})
		const budgets = SqlSchema.findAll({
			Request: Schema.Struct({
				from: Schema.DateTimeUtcFromMillis,
				month: Month,
				owner: AiCall.fields.owner,
				to: Schema.DateTimeUtcFromMillis
			}),
			Result: PayerBudget,
			execute: q => sql`
				WITH spend AS (
					SELECT spendSource, total(costUsd) costUsd, sum(estimated) estimatedCalls, sum(1-costKnown) unknownCostCalls
					FROM ai_calls WHERE owner = ${q.owner} AND at >= ${q.from} AND at < ${q.to} GROUP BY spendSource
				), limits AS (SELECT spendSource, amount FROM ${sql(MonthlyBudget.table)} WHERE owner = ${q.owner} AND month = ${q.month})
				SELECT spendSource, amount, coalesce(costUsd,0) costUsd, coalesce(estimatedCalls,0) estimatedCalls,
					coalesce(unknownCostCalls,0) unknownCostCalls FROM spend FULL JOIN limits USING (spendSource) ORDER BY spendSource
			`
		})
		const saveBudget = SqlSchema.void({
			Request: MonthlyBudget.insert,
			execute: q => sql`INSERT INTO ${sql(MonthlyBudget.table)} ${sql.insert(q)}
				ON CONFLICT (owner, month, spendSource) DO UPDATE SET amount = excluded.amount`
		})
		const saveUsage = Effect.fnUntraced(function* (
			id: UserId,
			provider: AiProvider,
			entry: AiUsageEntry,
			spendSource: SpendSource,
			finalUsage: boolean
		) {
			const tokens = Option.liftPredicate(
				entry.inputTokens + entry.outputTokens + entry.cacheReadTokens + entry.cacheWriteTokens,
				value =>
					(entry.inputReported || entry.outputReported || value > 0) && Schema.is(Schema.Int)(value) && value >= 0
			)
			yield* pipe(
				addUsage({
					app: entry.app,
					at: entry.at,
					costKnown: entry.costSource !== 'unknown',
					costUsd: Option.getOrElse(entry.costUsd, Function.constant(0)),
					estimated: entry.estimated,
					// Keep model identifiers, never free-form text or key-shaped values.
					model: Option.filter(entry.model, model =>
						Option.isSome(String.match(/^(?!(?:sk-|oc_sk_))[a-z0-9][a-z0-9._:/-]{0,255}$/u)(String.toLowerCase(model)))
					),
					owner: id,
					provider: Option.some(provider),
					spendSource,
					tokens,
					tokensKnown: Option.some(Option.isSome(tokens) && finalUsage && entry.inputReported && entry.outputReported)
				}),
				Reactivity.mutation({aiUsage: [id]}),
				withReactivity
			)
		})
		const report = Effect.fnUntraced(
			function* (owner: UserId, range: UsageRange) {
				const from = DateTime.startOf(range.sampledAt, 'month')
				const month = String.slice(0, 7)(DateTime.formatIso(from))
				const series = yield* listBuckets({...range, owner})
				return {
					budgets: yield* budgets({from, month, owner, to: DateTime.add(from, {months: 1})}),
					month,
					series,
					totals: totalsOf(series)
				}
			},
			sql.withTransaction,
			Effect.mapError(cause =>
				AuthError.make({cause, error: 'temporarily_unavailable', message: 'AI usage storage failed'})
			)
		)
		const reports = yield* shareUsageWindows((scope: {readonly id: UserId; readonly period: TimeFrame}) =>
			usageWindow(scope.period, {aiUsage: [scope.id]}, range => report(scope.id, range))
		)
		return {
			// `accepted`: the provider took the request (2xx), so a direct key's payer is known even if its usage never arrives.
			observe: Effect.fn('AiMetering.observe')(function* (
				id: UserId,
				provider: AiProvider,
				request: {app: Option.Option<AiApp>; at: DateTime.Utc; model: Option.Option<AiModelId>},
				response: {accepted: boolean; sse: boolean}
			) {
				return yield* observation(provider, request, response, (entry, payer, final) =>
					saveUsage(id, provider, entry, payer, final)
				)
			}),
			setBudget: Effect.fn('AiMetering.setBudget')((owner: UserId, input: SetBudget) =>
				pipe(
					saveBudget({...input, owner}),
					Reactivity.mutation({aiUsage: [owner]}),
					withReactivity,
					Effect.mapError(cause => AuthError.make({cause, message: 'Could not save monthly budget'}))
				)
			),
			usage: (id: UserId, period: TimeFrame) =>
				Stream.withSpan(reports({id, period}), 'AiMetering.usage', {
					attributes: {period, 'rpc.stream': true, userId: id}
				})
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
