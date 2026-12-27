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
	}),
	// One flag says a cost is uncertain, whoever paid, and a call is written once.
	'0024_calls': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE calls (
				owner TEXT NOT NULL,
				at INTEGER NOT NULL,
				app TEXT,
				model TEXT,
				provider TEXT,
				costUsd REAL NOT NULL,
				costUncertain INTEGER NOT NULL CHECK (costUncertain IN (0, 1)),
				tokens REAL NOT NULL,
				tokensUncertain INTEGER NOT NULL CHECK (tokensUncertain IN (0, 1))
			) STRICT
		`
		yield* sql`
			INSERT INTO calls SELECT owner, at, app, model, nullif(provider, 'openai'), costUsd,
				spendSource IN ('byok', 'openai') OR estimated OR NOT costKnown, coalesce(tokens, 0), tokensKnown IS NOT 1
			FROM ai_calls
		`
		yield* sql`DROP TABLE ai_calls`
		// OpenAI is no longer a provider here.
		yield* sql`DELETE FROM ai_keys WHERE provider = 'openai'`
		yield* sql`ALTER TABLE calls RENAME TO ai_calls`
		yield* sql`CREATE INDEX ai_calls_owner_at ON ai_calls (owner, at)`
		yield* sql`CREATE INDEX ai_calls_at ON ai_calls (at)`
	}),
	// Earlier calls still count for their apps. Nothing identifies the key they used.
	'0025_call_key': Effect.flatMap(SqlClient.SqlClient, sql => sql`ALTER TABLE ai_calls ADD COLUMN keyId TEXT`)
}
