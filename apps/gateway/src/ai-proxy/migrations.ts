import {Clock, Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0018_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE ai_keys (
				owner TEXT NOT NULL,
				provider TEXT NOT NULL CHECK (provider IN ('opencode', 'anthropic', 'openai')),
				secret TEXT NOT NULL,
				last4 TEXT NOT NULL,
				lastStatus INTEGER,
				keyId TEXT NOT NULL CHECK (length(keyId) > 0),
				addedAt INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (owner, provider)
			) STRICT, WITHOUT ROWID
		`
		// A revoked key leaves the live table at once, so no call can use it; it waits here for Undo, then goes for good.
		yield* sql`
			CREATE TABLE revoked_keys (
				id TEXT PRIMARY KEY,
				owner TEXT NOT NULL,
				provider TEXT NOT NULL,
				secret TEXT NOT NULL,
				last4 TEXT NOT NULL,
				lastStatus INTEGER,
				revokeId TEXT NOT NULL,
				deleteAt INTEGER NOT NULL,
				addedAt INTEGER NOT NULL DEFAULT 0
			) STRICT
		`
		yield* sql`
			CREATE TABLE ai_calls (
				owner TEXT NOT NULL,
				at INTEGER NOT NULL,
				spendSource TEXT NOT NULL CHECK (spendSource IN ('balance', 'byok', 'openai', 'free', 'go', 'go-plus')),
				costUsd REAL NOT NULL,
				estimated INTEGER NOT NULL CHECK (estimated IN (0, 1)),
				costKnown INTEGER NOT NULL CHECK (costKnown IN (0, 1)),
				provider TEXT CHECK (provider IN ('opencode', 'anthropic', 'openai')),
				app TEXT,
				model TEXT,
				tokens REAL,
				tokensKnown INTEGER CHECK (tokensKnown IN (0, 1)),
				keyId TEXT,
				id TEXT
			) STRICT
		`
		yield* sql`CREATE INDEX ai_calls_owner_at ON ai_calls (owner, at)`
		yield* sql`CREATE UNIQUE INDEX ai_calls_id ON ai_calls (id) WHERE id IS NOT NULL`
		// The usage sweep deletes by call time, not by owner.
		yield* sql`CREATE INDEX ai_calls_at ON ai_calls (at)`
	}),
	// Nothing reads which key made a call or when a key was saved.
	'0019_no_call_key': Effect.flatMap(SqlClient.SqlClient, sql => sql`ALTER TABLE ai_calls DROP COLUMN keyId`),
	'0020_no_key_added': Effect.flatMap(SqlClient.SqlClient, sql => sql`ALTER TABLE ai_keys DROP COLUMN addedAt`),
	'0021_no_revoked_key_added': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`ALTER TABLE revoked_keys DROP COLUMN addedAt`
	),
	// A deleted key is gone at once: nothing waits for an Undo.
	'0022_no_revoked_keys': Effect.flatMap(SqlClient.SqlClient, sql => sql`DROP TABLE revoked_keys`),
	// How many calls in a row a provider refused, and since when. A key refused before this was counted starts at one, now; a 403 said nothing of the key.
	'0023_refused_calls': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE ai_keys ADD COLUMN refusedCalls INTEGER NOT NULL DEFAULT 0`
		yield* sql`ALTER TABLE ai_keys ADD COLUMN refusedSince INTEGER`
		yield* sql`UPDATE ai_keys SET refusedCalls = 1, refusedSince = ${yield* Clock.currentTimeMillis} WHERE lastStatus = 401`
		yield* sql`UPDATE ai_keys SET lastStatus = NULL WHERE lastStatus = 403`
	})
}
