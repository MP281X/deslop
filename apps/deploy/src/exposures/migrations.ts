import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0005_baseline': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE exposures (
				name TEXT PRIMARY KEY,
				hostname TEXT NOT NULL,
				port INTEGER NOT NULL
			) STRICT
		`
	)
}
