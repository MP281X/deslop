import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const notificationMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			// Each incident has its own receipt, replaced in place.
			'0002_baseline': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`
					CREATE TABLE notification_devices (
						token TEXT PRIMARY KEY NOT NULL,
						owner TEXT NOT NULL,
						session TEXT,
						receipts TEXT NOT NULL DEFAULT '[]'
					) STRICT, WITHOUT ROWID
				`
			)
		}),
		table: 'notification_migrations'
	})
)
