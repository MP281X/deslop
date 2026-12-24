import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

// One statement per SQL call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0020_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// A channel is one activity's: every update and its end go through it. An abandoned update is not the last projection the iPhone received.
		yield* sql`
			CREATE TABLE activities (
				channel TEXT PRIMARY KEY,
				rideId TEXT NOT NULL,
				leg TEXT NOT NULL,
				bundle TEXT NOT NULL,
				startedAt INTEGER NOT NULL,
				endedAt INTEGER,
				props TEXT NOT NULL,
				abandonedUpdate TEXT,
				UNIQUE (rideId, leg, bundle)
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
	})
}
