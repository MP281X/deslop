import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'

export const impersonationsMigrations = layerMigrations('impersonations_migrations', {
	'0001_impersonations': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE impersonations (
				id INTEGER PRIMARY KEY NOT NULL,
				device TEXT NOT NULL,
				person TEXT,
				startedAt INTEGER NOT NULL,
				expiresAt INTEGER NOT NULL,
				endedAt INTEGER
			) STRICT
		`
		// A device is one person at a time.
		yield* sql`CREATE UNIQUE INDEX impersonations_open ON impersonations (device) WHERE endedAt IS NULL`
		yield* sql`CREATE TABLE device_marks (mark TEXT PRIMARY KEY, device TEXT NOT NULL) STRICT, WITHOUT ROWID`
	})
})
