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
			}),
			// Each incident now has its own receipt, replaced in place, instead of one list of keys and one send time per phone. Old receipts name no incident, so they are dropped: an incident still open is told once more.
			'0002_notification_receipts': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE TABLE notification_devices_new (
					token TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, session TEXT, receipts TEXT NOT NULL DEFAULT '[]'
				) STRICT, WITHOUT ROWID`
				yield* sql`INSERT INTO notification_devices_new (token, owner, session) SELECT token, owner, session FROM notification_devices`
				yield* sql`DROP TABLE notification_devices`
				yield* sql`ALTER TABLE notification_devices_new RENAME TO notification_devices`
			})
		}),
		table: 'notification_migrations'
	})
)
