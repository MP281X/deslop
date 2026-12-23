import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	// An exposure is desired state: a removal is saved as `removing` before any external change. Its owner is what listened on the port when it was published, as the worker's inventory named it.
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
	)
}
