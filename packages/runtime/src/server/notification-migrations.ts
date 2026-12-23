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
			),
			// Gateway lets one person in, so a phone names no owner. An app has one push-to-start token, on the phone that registered last.
			'0003_one_person': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notification_devices DROP COLUMN owner`
				yield* sql`ALTER TABLE notification_devices ADD COLUMN starts TEXT`
				yield* sql`CREATE UNIQUE INDEX notification_starts ON notification_devices (starts)`
			})
		}),
		table: 'notification_migrations'
	})
)
