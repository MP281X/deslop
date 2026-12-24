import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const sessionsMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			'0003_baseline': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`
					CREATE TABLE cookie_sessions (
						id TEXT PRIMARY KEY,
						userId TEXT NOT NULL,
						address TEXT,
						browser TEXT NOT NULL,
						createdAt INTEGER NOT NULL,
						lastSeenAt INTEGER NOT NULL,
						lastActivityAt INTEGER,
						name TEXT NOT NULL DEFAULT ''
					) STRICT
				`
				// A person's sessions are listed newest first and removed together without scanning everyone's.
				yield* sql`CREATE INDEX cookie_sessions_user ON cookie_sessions (userId, lastSeenAt)`
				// The live-sessions read for people filters by lease and returns only who and when.
				yield* sql`CREATE INDEX cookie_sessions_live ON cookie_sessions (lastSeenAt, userId, lastActivityAt)`
				// A revoked session leaves the live table at once, so every check refuses it as it refuses one never made; its row waits here for Undo, then goes for good.
				yield* sql`
					CREATE TABLE revoked_sessions (
						id TEXT PRIMARY KEY,
						userId TEXT NOT NULL,
						address TEXT,
						browser TEXT NOT NULL,
						createdAt INTEGER NOT NULL,
						lastSeenAt INTEGER NOT NULL,
						lastActivityAt INTEGER,
						revokedBy TEXT NOT NULL,
						revokeId TEXT NOT NULL,
						deleteAt INTEGER NOT NULL,
						name TEXT NOT NULL DEFAULT ''
					) STRICT
				`
			}),
			// Request counts are no longer kept; only a database from before the baseline still has their table.
			'0004_no_request_counts': Effect.flatMap(SqlClient.SqlClient, sql => sql`DROP TABLE IF EXISTS session_requests`),
			// A browser signed out is gone at once: nothing waits for an Undo.
			'0005_no_revoked_sessions': Effect.flatMap(SqlClient.SqlClient, sql => sql`DROP TABLE revoked_sessions`),
			// Which of the last 24 hours a browser was used in: a bit an hour, the lowest the hour of its last activity.
			'0006_active_hours': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`ALTER TABLE cookie_sessions ADD COLUMN activeHours INTEGER NOT NULL DEFAULT 1`
			)
		}),
		table: 'cookie_sessions_migrations'
	})
)
