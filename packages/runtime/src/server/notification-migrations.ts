import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

import {layerMigrations} from '#server/migrations.ts'

export const notificationMigrations = layerMigrations('notification_migrations', {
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
	}),
	// Existing phones already have receipts for past releases. Keep retries for any they still lack.
	'0004_registered': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE notification_devices ADD COLUMN registeredAt INTEGER NOT NULL DEFAULT 0`
	})
})
