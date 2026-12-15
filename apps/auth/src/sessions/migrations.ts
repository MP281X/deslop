import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const sessionsMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			'0001_cookie_sessions': Effect.flatMap(
				SqlClient.SqlClient,
				sql =>
					sql`CREATE TABLE cookie_sessions (id TEXT PRIMARY KEY, userId TEXT NOT NULL, address TEXT, browser TEXT NOT NULL, createdAt INTEGER NOT NULL, lastSeenAt INTEGER NOT NULL) STRICT`
			),
			// A person's sessions are listed newest first and removed together without scanning everyone's.
			'0002_user_sessions': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`CREATE INDEX cookie_sessions_user ON cookie_sessions (userId, lastSeenAt)`
			),
			'0003_meaningful_session_activity': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`ALTER TABLE cookie_sessions ADD COLUMN lastActivityAt INTEGER`
			),
			// Requests an app sent with a session, counted per session and clock minute (the minute number since the epoch); history starts the day this ships.
			'0004_session_requests': Effect.flatMap(
				SqlClient.SqlClient,
				sql =>
					sql`CREATE TABLE session_requests (sessionId TEXT NOT NULL, minute INTEGER NOT NULL, allowed INTEGER NOT NULL, denied INTEGER NOT NULL, PRIMARY KEY (sessionId, minute)) STRICT, WITHOUT ROWID`
			),
			// The live-sessions read for people filters by lease and returns only who and when.
			'0005_live_sessions': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`CREATE INDEX cookie_sessions_live ON cookie_sessions (lastSeenAt, userId, lastActivityAt)`
			)
		}),
		table: 'cookie_sessions_migrations'
	})
)
