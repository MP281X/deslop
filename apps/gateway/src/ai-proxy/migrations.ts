import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0023_baseline': Effect.gen(function* () {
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
				spendSource TEXT NOT NULL CHECK (spendSource IN ('balance', 'byok', 'openai', 'free', 'go', 'go-plus')),
				costUsd REAL NOT NULL,
				estimated INTEGER NOT NULL CHECK (estimated IN (0, 1)),
				costKnown INTEGER NOT NULL CHECK (costKnown IN (0, 1)),
				provider TEXT CHECK (provider IN ('opencode', 'anthropic', 'openai')),
				app TEXT,
				model TEXT,
				tokens REAL,
				tokensKnown INTEGER CHECK (tokensKnown IN (0, 1)),
				id TEXT
			) STRICT
		`
		yield* sql`CREATE INDEX ai_calls_owner_at ON ai_calls (owner, at)`
		yield* sql`CREATE UNIQUE INDEX ai_calls_id ON ai_calls (id) WHERE id IS NOT NULL`
		// The usage sweep deletes by call time, not by owner.
		yield* sql`CREATE INDEX ai_calls_at ON ai_calls (at)`
	})
}
