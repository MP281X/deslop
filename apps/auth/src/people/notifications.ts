import {Array, DateTime, Effect, Schema, Stream, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'
import {UserId} from '@deslop/runtime/shared/auth'

import {adminIds, isAdmin} from './server.ts'

export const requestNotifications = layerNotifications({
	app: 'auth',
	cooldown: '1 minute',
	eligible: (_, admin) => admin,
	events: Stream.tick('30 seconds'),
	read: Effect.fnUntraced(function* () {
		const sql = yield* SqlClient.SqlClient
		const admins = yield* adminIds
		const keys = pipe(
			yield* SqlSchema.findAll({
				Request: Schema.Void,
				Result: Schema.Struct({id: UserId, requestedAt: Schema.DateTimeUtcFromMillis}),
				execute: () => sql`SELECT id, requestedAt FROM members WHERE status = 'Waiting' AND requestedAt IS NOT NULL`
			})(),
			Array.filter(row => !isAdmin(admins, row.id)),
			Array.map(row => DateTime.formatIso(row.requestedAt))
		)
		return [Notice.make({audience: 'admin', body: 'Someone is waiting for approval.', keys, title: 'Access requested'})]
	})
})
