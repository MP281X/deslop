import {Array, Clock, Context, DateTime, Duration, Effect, Layer, Number, Predicate, Schema} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {outageUnlessRefused} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {AiCall, AiHour} from './contract.ts'

// AiProxy's migrations (ai_migrations) own the AI tables.

const HOUR = 3_600_000
type HoursOptions = {
	readonly elapsed?: {readonly end: DateTime.Utc; readonly start: DateTime.Utc}
	readonly hours: number
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly aiUsage: UserId
	}
}

export class AiMetering extends Context.Service<AiMetering>()('@deslop/gateway/ai-metering/server/AiMetering', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const withReactivity = Effect.provideService(Reactivity.Reactivity, yield* Reactivity.Reactivity)
		const save = SqlSchema.void({
			Request: AiCall.insert,
			execute: row => sql`INSERT INTO ${sql(AiCall.table)} ${sql.insert(row)}`
		})
		const listHours = SqlSchema.findAll({
			Request: Schema.Struct({end: Schema.Int, hours: Schema.Int, owner: AiCall.fields.owner, start: Schema.Int}),
			Result: AiHour,
			execute: query => sql`
				SELECT min(${Number.decrement(query.hours)}, CAST((${query.end} - at) / ${HOUR} AS INTEGER)) AS ago, app, model, provider, keyId, count(*) AS calls,
					total(costUsd) AS costUsd, max(costUncertain) AS costUncertain, total(tokens) AS tokens, max(tokensUncertain) AS tokensUncertain
				FROM ${sql(AiCall.table)}
				WHERE owner = ${query.owner} AND at BETWEEN ${query.start} AND ${query.end}
				GROUP BY 1, app, model, provider, keyId ORDER BY 1, app, model, provider, keyId
			`
		})
		// Thirty days is the furthest anything reads; the at index keeps it a range read.
		yield* everySoOften(
			'AiMetering.deleteOld',
			{every: '1 hour', failed: 'Old AI calls could not be deleted'},
			DateTime.now.pipe(
				Effect.map(DateTime.subtractDuration(Duration.days(30))),
				Effect.flatMap(
					before => sql`DELETE FROM ${sql(AiCall.table)} WHERE at < ${DateTime.toEpochMillis(before)} RETURNING at`
				),
				Effect.map(Array.isReadonlyArrayNonEmpty)
			)
		)
		return {
			// The wall counts the current clock hour. The tool supplies inclusive millisecond bounds.
			hours: Effect.fn('AiMetering.hours')(function* (owner: UserId, options: HoursOptions) {
				const until = Number.increment(Math.floor((yield* Clock.currentTimeMillis) / HOUR)) * HOUR
				const bounds = Predicate.isUndefined(options.elapsed)
					? {end: Number.decrement(until), start: until - options.hours * HOUR}
					: {end: DateTime.toEpochMillis(options.elapsed.end), start: DateTime.toEpochMillis(options.elapsed.start)}
				yield* Effect.annotateCurrentSpan({hours: options.hours, userId: owner})
				return yield* listHours({...bounds, hours: options.hours, owner})
			}, outageUnlessRefused('AI usage storage failed')),
			// Counts one call a provider took. A count that fails to save never fails the call.
			record: Effect.fn('AiMetering.record')((call: typeof AiCall.insert.Type) =>
				Effect.ignore(withReactivity(Reactivity.mutation(save(call), {aiUsage: [call.owner]})), {
					log: 'Warn',
					message: 'AI usage could not be saved'
				})
			)
		}
	})
}) {
	static readonly layer = Layer.effect(AiMetering, AiMetering.make)
}
