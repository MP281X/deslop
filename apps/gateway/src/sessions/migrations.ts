import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const sessionsMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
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
			})
		}),
		table: 'cookie_sessions_migrations'
	})
)
