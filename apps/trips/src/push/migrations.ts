import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0023_baseline': Effect.gen(function* () {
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
				props TEXT,
				UNIQUE (rideId, leg, bundle)
			) STRICT
		`
		// Channels still to end or delete.
		yield* sql`
			CREATE TABLE retirements (
				channel TEXT PRIMARY KEY,
				bundle TEXT NOT NULL,
				action TEXT NOT NULL DEFAULT 'delete'
			) STRICT, WITHOUT ROWID
		`
	})
}
