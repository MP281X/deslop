import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

// One statement per SQL call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0018_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// A token names the iPhone it belongs to and the session that registered it.
		yield* sql`
			CREATE TABLE devices (
				token TEXT PRIMARY KEY,
				bundle TEXT NOT NULL,
				kind TEXT NOT NULL,
				phone TEXT NOT NULL,
				registeredAt INTEGER,
				sessionId TEXT
			) STRICT, WITHOUT ROWID
		`
		// A channel is one activity's: every update and its end go through it. An abandoned update is not the last projection the iPhone received.
		yield* sql`
			CREATE TABLE activities (
				channel TEXT PRIMARY KEY,
				flightId TEXT NOT NULL,
				leg TEXT NOT NULL,
				bundle TEXT NOT NULL,
				phone TEXT NOT NULL,
				startedAt INTEGER NOT NULL,
				endedAt INTEGER,
				props TEXT NOT NULL,
				abandonedUpdate TEXT,
				UNIQUE (flightId, leg, bundle)
			) STRICT
		`
		// Channels still to end or delete.
		yield* sql`
			CREATE TABLE retirements (
				channel TEXT PRIMARY KEY,
				bundle TEXT NOT NULL,
				props TEXT,
				retiredAt INTEGER NOT NULL
			) STRICT, WITHOUT ROWID
		`
		// A legacy receipt still suppresses repeats but cannot establish APNs acceptance.
		yield* sql`
			CREATE TABLE deliveries (
				flightId TEXT NOT NULL,
				category TEXT NOT NULL,
				value TEXT,
				sentAt INTEGER NOT NULL,
				token TEXT NOT NULL,
				disposition TEXT NOT NULL DEFAULT 'legacy' CHECK (disposition IN ('legacy', 'accepted'))
			) STRICT
		`
		yield* sql`CREATE UNIQUE INDEX delivery_value ON deliveries (flightId, category, value, token) WHERE value IS NOT NULL`
		yield* sql`CREATE UNIQUE INDEX delivery_once ON deliveries (flightId, category, token) WHERE value IS NULL`
		// A round reads one flight's receipts in the order they were sent; neither partial unique index covers that read.
		yield* sql`CREATE INDEX delivery_order ON deliveries (flightId, sentAt)`
	})
}
