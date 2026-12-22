import {Array, Effect, Layer} from 'effect'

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
			),
			// One person: a session keeps the name it signed in with, and the people, their Tailscale accounts and the request counts go. A release from before makes the people's tables again by itself, so going back to it lets the owner in; it still writes the counts, so that table stays, empty.
			'0003_one_person': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE cookie_sessions ADD COLUMN name TEXT NOT NULL DEFAULT ''`
				yield* sql`ALTER TABLE revoked_sessions ADD COLUMN name TEXT NOT NULL DEFAULT ''`
				const people = yield* sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'members'`
				if (Array.isReadonlyArrayNonEmpty(people)) {
					yield* sql`UPDATE cookie_sessions SET name = coalesce((SELECT name FROM members WHERE members.id = userId), '')`
					yield* sql`UPDATE revoked_sessions SET name = coalesce((SELECT name FROM members WHERE members.id = userId), '')`
				}
				yield* sql`DROP TABLE IF EXISTS members`
				yield* sql`DROP TABLE IF EXISTS tailnet_bindings`
				yield* sql`DROP TABLE IF EXISTS members_migrations`
				yield* sql`DELETE FROM session_requests`
			})
		}),
		table: 'cookie_sessions_migrations'
	})
)
