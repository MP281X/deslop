import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const sessionsMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			'0001_sessions': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE TABLE cookie_sessions (id TEXT PRIMARY KEY, userId TEXT NOT NULL, address TEXT, browser TEXT NOT NULL, createdAt INTEGER NOT NULL, lastSeenAt INTEGER NOT NULL, lastActivityAt INTEGER) STRICT`
				// A person's sessions are listed newest first and removed together without scanning everyone's.
				yield* sql`CREATE INDEX cookie_sessions_user ON cookie_sessions (userId, lastSeenAt)`
				// The live-sessions read for people filters by lease and returns only who and when.
				yield* sql`CREATE INDEX cookie_sessions_live ON cookie_sessions (lastSeenAt, userId, lastActivityAt)`
				// Requests an app sent with a session, counted per session and clock minute (the minute number since the epoch).
				yield* sql`CREATE TABLE session_requests (sessionId TEXT NOT NULL, minute INTEGER NOT NULL, allowed INTEGER NOT NULL, denied INTEGER NOT NULL, PRIMARY KEY (sessionId, minute)) STRICT, WITHOUT ROWID`
			}),
			// A revoked session leaves the live table at once, so every check refuses it as it refuses one never made; its row waits here for Undo, then goes for good.
			'0002_revoked_sessions': Effect.flatMap(
				SqlClient.SqlClient,
				sql =>
					sql`CREATE TABLE revoked_sessions (id TEXT PRIMARY KEY, userId TEXT NOT NULL, address TEXT, browser TEXT NOT NULL, createdAt INTEGER NOT NULL, lastSeenAt INTEGER NOT NULL, lastActivityAt INTEGER, revokedBy TEXT NOT NULL, revokeId TEXT NOT NULL, deleteAt INTEGER NOT NULL) STRICT`
			)
		}),
		table: 'cookie_sessions_migrations'
	})
)
