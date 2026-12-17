import {Array, Clock, Effect, Function, Option, Schema, Stream, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'
import {UserId} from '@deslop/runtime/shared/auth'

import {pendingApprovals} from '#people/server.ts'

// Compare the last hour to the previous day's hourly average. Use only priced calls, including final provider estimates.
export function unusualSpend(recent: number, previous: number) {
	return recent >= 5 && recent > (3 * previous) / 24
}

export const gatewayNotifications = layerNotifications({
	app: 'gateway',
	cooldown: '15 minutes',
	eligible: Function.constTrue,
	events: Stream.tick('30 seconds'),
	read: Effect.fnUntraced(function* (owners: readonly UserId[]) {
		const sql = yield* SqlClient.SqlClient
		const now = yield* Clock.currentTimeMillis
		const since = now - 3_600_000
		const spend = yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				estimated: Schema.BooleanFromBit,
				owner: UserId,
				previous: Schema.Finite,
				recent: Schema.Finite
			}),
			execute:
				() => sql`SELECT owner, max(estimated) AS estimated, total(costUsd) FILTER (WHERE at >= ${since}) AS recent,
				total(costUsd) FILTER (WHERE at < ${since}) AS previous FROM ai_calls
				WHERE owner IN ${sql.in(owners)} AND at >= ${since - 86_400_000} AND at <= ${now}
				AND costKnown AND spendSource IN ('balance', 'byok', 'openai') GROUP BY owner`
		})()
		const pending = yield* pendingApprovals
		return [
			Notice.make({
				audience: 'admin',
				body: 'Someone is waiting for approval.',
				keys: pending,
				path: Option.some('/?section=people'),
				title: 'Access requested'
			}),
			...pipe(
				spend,
				Array.filter(row => unusualSpend(row.recent, row.previous)),
				Array.map(row =>
					Notice.make({
						audience: {owner: row.owner},
						body: 'Check the last hour of AI usage.',
						keys: ['spend'],
						title: row.estimated ? 'Unusually high estimated spending' : 'Unusually high spending'
					})
				)
			)
		]
	})
})
