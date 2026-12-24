import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0004_baseline': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE exposures (
				name TEXT PRIMARY KEY,
				hostname TEXT NOT NULL,
				port INTEGER NOT NULL,
				state TEXT NOT NULL,
				owner TEXT NOT NULL
			) STRICT
		`
	),
	// The rows alone say what is public: a removed app has none, and its port belongs to the service of its name.
	'0005_rows_are_public': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DELETE FROM exposures WHERE state = 'removing'`
		yield* sql`ALTER TABLE exposures DROP COLUMN state`
		yield* sql`ALTER TABLE exposures DROP COLUMN owner`
	})
}
