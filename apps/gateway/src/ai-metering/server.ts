import {Array, Clock, Context, DateTime, Duration, Effect, Layer, Number, Option, Schema} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {AuthError} from '@deslop/runtime/shared/auth'
import type {UserId} from '@deslop/runtime/shared/auth'

import {AiCall, AiHour} from './contract.ts'

// AiProxy's migrations (ai_migrations) own the AI tables.

const HOUR = 3_600_000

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
			Request: Schema.Struct({hour: Schema.Int, hours: Schema.Int, owner: AiCall.fields.owner}),
			Result: AiHour,
			execute: query => sql`
				SELECT ${query.hour} - at / ${sql.literal(`${HOUR}`)} AS ago, app, model, provider, count(*) AS calls,
					total(costUsd) AS costUsd, max(costUncertain) AS costUncertain, total(tokens) AS tokens, max(tokensUncertain) AS tokensUncertain
				FROM ${sql(AiCall.table)}
				WHERE owner = ${query.owner} AND at >= ${Number.increment(query.hour - query.hours) * HOUR} AND at < ${Number.increment(query.hour) * HOUR}
				GROUP BY 1, app, model, provider ORDER BY 1, app, model, provider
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
			// What was used in each of the last hours, whole hours in UTC, the one now included.
			hours: Effect.fn('AiMetering.hours')(
				function* (id: UserId, hours: number) {
					yield* Effect.annotateCurrentSpan({hours, userId: id})
					return yield* listHours({hour: Math.floor((yield* Clock.currentTimeMillis) / HOUR), hours, owner: id})
				},
				Effect.mapError(cause =>
					AuthError.make({cause: Option.some(cause), message: 'AI usage storage failed', reason: 'Unavailable'})
				)
			),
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
