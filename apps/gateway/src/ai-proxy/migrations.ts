import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_ai': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE ai_keys (
				owner TEXT NOT NULL,
				provider TEXT NOT NULL,
				secret TEXT NOT NULL,
				last4 TEXT NOT NULL,
				lastStatus INTEGER,
				PRIMARY KEY (owner, provider)
			) STRICT, WITHOUT ROWID
		`
		// Keyed by person then hour, so a person's period reads as one range of the table.
		yield* sql`
			CREATE TABLE ai_usage (
				owner TEXT NOT NULL,
				hour INTEGER NOT NULL,
				provider TEXT NOT NULL,
				costUsd REAL NOT NULL,
				unknownCostCalls INTEGER NOT NULL,
				PRIMARY KEY (owner, hour, provider)
			) STRICT, WITHOUT ROWID
		`
	}),
	'0002_opencode_only': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DELETE FROM ai_keys WHERE provider IN ('anthropic', 'openrouter')`
		yield* sql`DELETE FROM ai_usage WHERE provider IN ('anthropic', 'openrouter')`
	}),
	'0003_single_opencode': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_keys_new (
			owner TEXT PRIMARY KEY NOT NULL,
			connectionUrl TEXT,
			secret TEXT NOT NULL,
			last4 TEXT NOT NULL,
			lastStatus INTEGER
		) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO ai_keys_new (owner, secret, last4, lastStatus)
			SELECT owner, secret, last4, lastStatus FROM (
				SELECT *, row_number() OVER (PARTITION BY owner ORDER BY provider = 'opencode-zen' DESC) AS position
				FROM ai_keys
			) WHERE position = 1`
		yield* sql`DROP TABLE ai_keys`
		yield* sql`ALTER TABLE ai_keys_new RENAME TO ai_keys`
		yield* sql`CREATE TABLE ai_usage_new (
			owner TEXT NOT NULL, hour INTEGER NOT NULL, costUsd REAL NOT NULL, unknownCostCalls INTEGER NOT NULL,
			PRIMARY KEY (owner, hour)
		) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO ai_usage_new SELECT owner, hour, sum(costUsd), sum(unknownCostCalls) FROM ai_usage GROUP BY owner, hour`
		yield* sql`DROP TABLE ai_usage`
		yield* sql`ALTER TABLE ai_usage_new RENAME TO ai_usage`
	}),
	'0004_spend_source': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_usage_new (
			owner TEXT NOT NULL, hour INTEGER NOT NULL, spendSource TEXT NOT NULL,
			costUsd REAL NOT NULL, unknownCostCalls INTEGER NOT NULL, estimatedCalls INTEGER NOT NULL,
			PRIMARY KEY (owner, hour, spendSource)
		) STRICT, WITHOUT ROWID`
		// Earlier aggregates mixed balances and estimates; they cannot be attributed retrospectively.
		yield* sql`INSERT INTO ai_usage_new SELECT owner, hour, 'unattributed', costUsd, unknownCostCalls, 0 FROM ai_usage`
		yield* sql`DROP TABLE ai_usage`
		yield* sql`ALTER TABLE ai_usage_new RENAME TO ai_usage`
	}),
	'0005_payer_required': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_usage_new (
			owner TEXT NOT NULL, hour INTEGER NOT NULL,
			spendSource TEXT NOT NULL CHECK (spendSource IN ('balance', 'byok', 'free', 'go', 'go-plus')),
			costUsd REAL NOT NULL, unknownCostCalls INTEGER NOT NULL, estimatedCalls INTEGER NOT NULL,
			PRIMARY KEY (owner, hour, spendSource)
		) STRICT, WITHOUT ROWID`
		// Spend recorded before it was split by payer is dropped, not guessed.
		yield* sql`INSERT INTO ai_usage_new SELECT * FROM ai_usage WHERE spendSource <> 'unattributed'`
		yield* sql`DROP TABLE ai_usage`
		yield* sql`ALTER TABLE ai_usage_new RENAME TO ai_usage`
	}),
	'0006_anthropic_key': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_keys_new (
			owner TEXT NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('opencode', 'anthropic')),
			secret TEXT NOT NULL, last4 TEXT NOT NULL, lastStatus INTEGER,
			PRIMARY KEY (owner, provider)
		) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO ai_keys_new SELECT owner, 'opencode', secret, last4, lastStatus FROM ai_keys`
		yield* sql`DROP TABLE ai_keys`
		yield* sql`ALTER TABLE ai_keys_new RENAME TO ai_keys`
	}),
	'0007_openai_key': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_keys_new (
			owner TEXT NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('opencode', 'anthropic', 'openai')),
			secret TEXT NOT NULL, last4 TEXT NOT NULL, lastStatus INTEGER,
			PRIMARY KEY (owner, provider)
		) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO ai_keys_new SELECT * FROM ai_keys`
		yield* sql`DROP TABLE ai_keys`
		yield* sql`ALTER TABLE ai_keys_new RENAME TO ai_keys`
		yield* sql`CREATE TABLE ai_usage_new (
			owner TEXT NOT NULL, hour INTEGER NOT NULL,
			spendSource TEXT NOT NULL CHECK (spendSource IN ('balance', 'byok', 'openai', 'free', 'go', 'go-plus')),
			costUsd REAL NOT NULL, unknownCostCalls INTEGER NOT NULL, estimatedCalls INTEGER NOT NULL,
			PRIMARY KEY (owner, hour, spendSource)
		) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO ai_usage_new SELECT * FROM ai_usage`
		yield* sql`DROP TABLE ai_usage`
		yield* sql`ALTER TABLE ai_usage_new RENAME TO ai_usage`
	}),
	// Each historical hour becomes one call carrying its full cost and any uncertainty.
	'0008_ai_calls': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_calls (
			owner TEXT NOT NULL, at INTEGER NOT NULL,
			spendSource TEXT NOT NULL CHECK (spendSource IN ('balance', 'byok', 'openai', 'free', 'go', 'go-plus')),
			costUsd REAL NOT NULL,
			estimated INTEGER NOT NULL CHECK (estimated IN (0, 1)),
			costKnown INTEGER NOT NULL CHECK (costKnown IN (0, 1))
		) STRICT`
		yield* sql`INSERT INTO ai_calls (owner, at, spendSource, costUsd, estimated, costKnown)
			SELECT owner, hour, spendSource, costUsd, estimatedCalls > 0, unknownCostCalls = 0 FROM ai_usage`
		yield* sql`DROP TABLE ai_usage`
		yield* sql`CREATE INDEX ai_calls_owner_at ON ai_calls (owner, at)`
	}),
	'0009_ai_call_dimensions': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE ai_calls ADD COLUMN provider TEXT CHECK (provider IN ('opencode', 'anthropic', 'openai'))`
		yield* sql`ALTER TABLE ai_calls ADD COLUMN app TEXT`
		yield* sql`ALTER TABLE ai_calls ADD COLUMN model TEXT`
		yield* sql`ALTER TABLE ai_calls ADD COLUMN tokens REAL`
		yield* sql`ALTER TABLE ai_calls ADD COLUMN tokensKnown INTEGER CHECK (tokensKnown IN (0, 1))`
	}),
	'0010_monthly_budgets': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
		CREATE TABLE monthly_budgets (owner TEXT NOT NULL, month TEXT NOT NULL, spendSource TEXT NOT NULL,
			amount REAL NOT NULL CHECK (amount >= 0), PRIMARY KEY (owner, month, spendSource)) STRICT
	`
	),
	'0011_ai_key_usage': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE ai_keys_new (
			owner TEXT NOT NULL, provider TEXT NOT NULL CHECK (provider IN ('opencode', 'anthropic', 'openai')),
			secret TEXT NOT NULL, last4 TEXT NOT NULL, lastStatus INTEGER,
			keyId TEXT NOT NULL CHECK (length(keyId) > 0),
			PRIMARY KEY (owner, provider)
		) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO ai_keys_new (owner, provider, secret, last4, lastStatus, keyId)
			SELECT owner, provider, secret, last4, lastStatus, lower(hex(randomblob(16))) FROM ai_keys`
		yield* sql`DROP TABLE ai_keys`
		yield* sql`ALTER TABLE ai_keys_new RENAME TO ai_keys`
		// Earlier calls stay in provider totals but cannot be assigned to any key.
		yield* sql`ALTER TABLE ai_calls ADD COLUMN keyId TEXT`
	}),
	'0012_drop_monthly_budgets': Effect.flatMap(SqlClient.SqlClient, sql => sql`DROP TABLE monthly_budgets`),
	'0013_key_added': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`ALTER TABLE ai_keys ADD COLUMN addedAt INTEGER NOT NULL DEFAULT 0`
	),
	// Earlier calls are already settled. Only new receipts need a stable id.
	'0014_ai_receipts': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE ai_calls ADD COLUMN id TEXT`
		yield* sql`CREATE UNIQUE INDEX ai_calls_id ON ai_calls (id) WHERE id IS NOT NULL`
	}),
	// The usage sweep deletes by call time, not by owner or key.
	'0015_ai_calls_at': Effect.flatMap(SqlClient.SqlClient, sql => sql`CREATE INDEX ai_calls_at ON ai_calls (at)`),
	// T3 now connects agents to each MCP server itself, so Gateway's MCP connections, their grants, tool lists and call counts go, children first.
	'0016_drop_mcp_connections': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		for (const table of [
			'connection_tools',
			'connection_grants',
			'mcp_calls',
			'connections',
			'connections_migrations'
		]) {
			yield* sql`DROP TABLE IF EXISTS ${sql(table)}`
		}
	}),
	// A revoked key leaves the live table at once, so no call can use it; it waits here for Undo, then goes for good.
	'0017_revoked_keys': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`CREATE TABLE revoked_keys (
			id TEXT PRIMARY KEY, owner TEXT NOT NULL, provider TEXT NOT NULL, secret TEXT NOT NULL, last4 TEXT NOT NULL,
			lastStatus INTEGER, addedAt INTEGER NOT NULL, revokeId TEXT NOT NULL, deleteAt INTEGER NOT NULL
		) STRICT`
	),
	// Nothing reads when a key was saved any more. The column stays for the release before, as `ai_keys` has it.
	'0018_unread_added': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE revoked_keys DROP COLUMN addedAt`
		yield* sql`ALTER TABLE revoked_keys ADD COLUMN addedAt INTEGER NOT NULL DEFAULT 0`
	})
}
