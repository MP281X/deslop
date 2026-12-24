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
	}),
	// The iPhone that registered last for each app moves to the shared `notification_devices` with what it was told: a delay and a connection once per step, the others by their latest value.
	'0019_shared_notifications': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			INSERT INTO notification_devices (token, session, starts, receipts)
			SELECT lower(token), sessionId, bundle, (
				SELECT json_group_array(json_object(
					'at', sentAt, 'id', id, 'level', 'active', 'open', json('false'), 'print', print
				)) FROM (
					SELECT max(sentAt) AS sentAt, coalesce(value, '') AS print,
						flightId || ':' || category || iif(category IN ('delay', 'connection'), coalesce(':' || value, ''), '') AS id
					FROM deliveries WHERE deliveries.token = latest.token GROUP BY id
				)
			) FROM (
				SELECT *, row_number() OVER (PARTITION BY bundle ORDER BY registeredAt DESC, token) AS position
				FROM devices WHERE kind = 'start' AND registeredAt IS NOT NULL
			) AS latest WHERE position = 1
		`
		yield* sql`DROP TABLE deliveries`
		yield* sql`DROP TABLE devices`
		yield* sql`ALTER TABLE activities DROP COLUMN phone`
	}),
	// What Apple did not take is sent again by the next round, so nothing is kept of it.
	'0020_one_activity_row': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE retirements`
		yield* sql`ALTER TABLE activities DROP COLUMN abandonedUpdate`
	})
}
