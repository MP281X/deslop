import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0025_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// How many calls in a row the provider refused, and since when.
		yield* sql`
			CREATE TABLE ai_keys (
				owner TEXT NOT NULL,
				provider TEXT NOT NULL CHECK (provider IN ('opencode', 'anthropic', 'openai')),
				secret TEXT NOT NULL,
				last4 TEXT NOT NULL,
				lastStatus INTEGER,
				keyId TEXT NOT NULL CHECK (length(keyId) > 0),
				refusedCalls INTEGER NOT NULL DEFAULT 0,
				refusedSince INTEGER,
				PRIMARY KEY (owner, provider)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`
			CREATE TABLE ai_calls (
				owner TEXT NOT NULL,
				at INTEGER NOT NULL,
				app TEXT,
				model TEXT,
				provider TEXT,
				costUsd REAL NOT NULL,
				costUncertain INTEGER NOT NULL CHECK (costUncertain IN (0, 1)),
				tokens REAL NOT NULL,
				tokensUncertain INTEGER NOT NULL CHECK (tokensUncertain IN (0, 1)),
				keyId TEXT
			) STRICT
		`
		yield* sql`CREATE INDEX ai_calls_owner_at ON ai_calls (owner, at)`
		yield* sql`CREATE INDEX ai_calls_at ON ai_calls (at)`
	})
}
