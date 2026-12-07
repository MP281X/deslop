import type {DateTime} from 'effect'
import {Context, Effect, Function, Layer, Option, Schema, Stream, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import type {AiApp, AiModelId} from '@deslop/runtime/shared/ai'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {AiCall, AiUsageBucket} from './contract.ts'
import type {AiKeyUsageRequest, AiUsageEntry, SpendSource} from './contract.ts'
import {observation} from './observation.ts'

import {AiKey, AiKeyItem, AiProvider} from '#ai-proxy/contract.ts'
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
		const addUsage = SqlSchema.void({
			Request: AiCall.insert,
			execute: row => sql`INSERT INTO ${sql(AiCall.table)} ${sql.insert(row)}`
		})
		const currentKey = SqlSchema.findOneOption({
			Request: Schema.Struct({owner: AiKey.fields.owner, provider: AiProvider}),
			Result: Schema.Struct({...AiKeyItem.fields, keyId: AiKey.fields.keyId}),
			execute: q => sql`
				SELECT keyId, last4, lastStatus, provider FROM ${sql(AiKey.table)}
				WHERE owner = ${q.owner} AND provider = ${q.provider}
			`
		})
		// One read per report: the totals are summed from these buckets, so the figure and its sparkline always agree.
		const listBuckets = SqlSchema.findAll({
			Request: Schema.Struct({
				...UsageRange.fields,
				key: Schema.OptionFromOptionalKey(Schema.Struct(Struct.pick(AiKey.fields, ['keyId', 'provider']))),
				owner: AiCall.fields.owner
			}),
			Result: AiUsageBucket,
			execute: query => sql`
				SELECT at - at % ${query.size} AS at, spendSource, provider, app, model,
					total(costUsd) AS costUsd, sum(1 - costKnown) AS unknownCostCalls, sum(estimated) AS estimatedCalls,
					sum(tokens) AS tokens, sum(1 - coalesce(tokensKnown, 0)) AS unknownTokenRows
				FROM ${sql(AiCall.table)} WHERE owner = ${query.owner} AND at >= ${query.from} AND at < ${query.to}
				${Option.match(Option.fromUndefinedOr(query.key), {
					onNone: () => sql``,
					onSome: key => sql`AND provider = ${key.provider} AND keyId = ${key.keyId}`
				})}
				GROUP BY 1, spendSource, provider, app, model ORDER BY 1, spendSource, provider, app, model
			`
		})
		const saveUsage = Effect.fnUntraced(function* (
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
				addUsage({
					app: entry.app,
					at: entry.at,
					costKnown: entry.costSource !== 'unknown',
					costUsd: Option.getOrElse(entry.costUsd, Function.constant(0)),
					estimated: entry.estimated,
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
			return {series: yield* listBuckets({...range, key: Option.none(), owner})}
		}, asUsageError)
		const keyReport = Effect.fnUntraced(
			function* (owner: UserId, provider: AiProvider, range: UsageRange) {
				const current = yield* currentKey({owner, provider})
				if (Option.isNone(current)) return {key: Option.none(), series: []}
				const series = yield* listBuckets({...range, key: Option.some({keyId: current.value.keyId, provider}), owner})
				return {key: Option.some(Struct.pick(current.value, ['last4', 'lastStatus', 'provider'])), series}
			},
			sql.withTransaction,
			asUsageError
		)
		const reports = yield* shareUsageWindows((scope: {readonly id: UserId; readonly period: TimeFrame}) =>
			usageWindow(scope.period, {aiUsage: [scope.id]}, range => report(scope.id, range))
		)
		const keyReports = yield* shareUsageWindows((scope: AiKeyUsageRequest & {readonly id: UserId}) =>
			usageWindow(scope.period, {aiKeys: [scope.id], aiUsage: [scope.id]}, range =>
				keyReport(scope.id, scope.provider, range)
			)
		)
		return {
			keyUsage: (id: UserId, request: AiKeyUsageRequest) =>
				Stream.withSpan(keyReports({...request, id}), 'AiMetering.keyUsage', {
					attributes: {period: request.period, provider: request.provider, 'rpc.stream': true, userId: id}
				}),
			// `accepted`: the provider took the request (2xx), so a direct key's payer is known even if its usage never arrives.
			observe: Effect.fn('AiMetering.observe')(function* (
				key: AiKeyIdentity,
				request: {app: Option.Option<AiApp>; at: DateTime.Utc; model: Option.Option<AiModelId>},
				response: {accepted: boolean; sse: boolean}
			) {
				return yield* observation(key.provider, request, response, (entry, payer, final) =>
					saveUsage(key, entry, payer, {finalUsage: final})
				)
			}),
			usage: (id: UserId, period: TimeFrame) =>
				Stream.withSpan(reports({id, period}), 'AiMetering.usage', {
					attributes: {period, 'rpc.stream': true, userId: id}
				})
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
