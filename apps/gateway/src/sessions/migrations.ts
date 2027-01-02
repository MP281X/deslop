import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'

export const sessionsMigrations = layerMigrations('cookie_sessions_migrations', {
	'0007_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// `activeHours` holds which of the last 24 hours it was used in: a bit an hour, the lowest the hour of its last activity.
		yield* sql`
			CREATE TABLE cookie_sessions (
				id TEXT PRIMARY KEY,
				userId TEXT NOT NULL,
				address TEXT,
				browser TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				expiresAt INTEGER NOT NULL,
				lastActivityAt INTEGER,
				name TEXT NOT NULL DEFAULT '',
				activeHours INTEGER NOT NULL DEFAULT 1
			) STRICT
		`
		yield* sql`CREATE INDEX cookie_sessions_user ON cookie_sessions (userId, expiresAt)`
		yield* sql`CREATE INDEX cookie_sessions_live ON cookie_sessions (expiresAt, userId, lastActivityAt)`
	}),
	'0008_mark': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`ALTER TABLE cookie_sessions ADD COLUMN mark TEXT`
	})
})
