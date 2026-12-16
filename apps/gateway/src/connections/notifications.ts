import {Array, Clock, Effect, Function, Option, Schema, Stream, Struct, pipe} from 'effect'

import {HttpClientRequest} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'
import {Origins} from '@deslop/runtime/server/origins'
import {UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {APPROVALS_PATH, ApprovalKeys} from '@deslop/runtime/shared/identity'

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
		const expired = yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({generation: Schema.String}),
			execute: () => sql`SELECT generation FROM connections JOIN connection_grants ON id = serverId
				WHERE mode = 'oauth' AND expiresAt <= ${now} AND refreshToken IS NULL AND renewalPending = 0`
		})()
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
		const domain = yield* Effect.fromOption((yield* Origins).domain)
		const pending = yield* fetchDecoded(
			HttpClientRequest.get(new URL(APPROVALS_PATH, domain.auth)),
			okJson(ApprovalKeys),
			'10 seconds'
		)
		return [
			Notice.make({
				audience: 'admin',
				body: 'Someone is waiting for approval.',
				keys: pending,
				path: Option.some('/?section=people'),
				title: 'Access requested'
			}),
			Notice.make({
				audience: 'admin',
				body: 'Reconnect an expired server.',
				keys: Array.map(expired, Struct.get('generation')),
				title: 'Authorization expired'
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
