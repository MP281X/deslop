import {Duration, Effect} from 'effect'

import {SqlClient} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'

export const sessionsMigrations = layerMigrations('cookie_sessions_migrations', {
	'0006_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// `activeHours` holds which of the last 24 hours it was used in: a bit an hour, the lowest the hour of its last activity.
		yield* sql`
			CREATE TABLE cookie_sessions (
				id TEXT PRIMARY KEY,
				userId TEXT NOT NULL,
				address TEXT,
				browser TEXT NOT NULL,
				createdAt INTEGER NOT NULL,
				lastSeenAt INTEGER NOT NULL,
				lastActivityAt INTEGER,
				name TEXT NOT NULL DEFAULT '',
				activeHours INTEGER NOT NULL DEFAULT 1
			) STRICT
		`
		// A person's sessions are listed newest first and removed together without scanning everyone's.
		yield* sql`CREATE INDEX cookie_sessions_user ON cookie_sessions (userId, lastSeenAt)`
		// The live-sessions read for people filters by lease and returns only who and when.
		yield* sql`CREATE INDEX cookie_sessions_live ON cookie_sessions (lastSeenAt, userId, lastActivityAt)`
	}),
	// Old leases ended thirty days after lastSeenAt, including the backdated one-minute handoffs.
	'0007_expiry': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE cookie_sessions RENAME COLUMN lastSeenAt TO expiresAt`
		yield* sql`UPDATE cookie_sessions SET expiresAt = expiresAt + ${Duration.toMillis(Duration.days(30))}`
	})
})
