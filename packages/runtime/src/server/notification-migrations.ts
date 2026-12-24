import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const notificationMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			// Each incident has its own receipt, replaced in place. An app has one push-to-start token, on the phone that registered last.
			'0003_baseline': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`
					CREATE TABLE notification_devices (
						token TEXT PRIMARY KEY NOT NULL,
						session TEXT,
						receipts TEXT NOT NULL DEFAULT '[]',
						starts TEXT
					) STRICT, WITHOUT ROWID
				`
				yield* sql`CREATE UNIQUE INDEX notification_starts ON notification_devices (starts)`
			})
		}),
		table: 'notification_migrations'
	})
)
