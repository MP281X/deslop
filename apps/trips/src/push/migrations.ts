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
	}),
	// A running activity stays on the phone: its legs gain what the island now draws, and the next round sends them right.
	'0021_leg_colours': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const legs = sql.literal(`
			json_set(props, '$.legs', json((
				SELECT json_group_array(json_set(
					value, '$.from', '', '$.goAt', json_extract(value, '$.departsAt'),
					'$.paces', json('{"going":"healthy","waiting":"healthy"}')
				) ORDER BY key) FROM json_each(props, '$.legs')
			)))
		`)
		yield* sql`UPDATE activities SET props = ${legs}`
		yield* sql`UPDATE retirements SET props = ${legs} WHERE props IS NOT NULL`
	}),
	// Every update fits Apple's limit, so none is ever given up.
	'0022_no_abandoned_updates': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE activities DROP COLUMN abandonedUpdate`
	})
}
