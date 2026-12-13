import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const notificationMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			'0001_notification_devices': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE TABLE notification_devices (
					token TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, session TEXT,
					delivered TEXT NOT NULL DEFAULT '[]', sentAt INTEGER
				) STRICT, WITHOUT ROWID`
			})
		}),
		table: 'notification_migrations'
	})
)
