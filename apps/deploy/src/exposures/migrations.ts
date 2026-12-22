import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_exposures': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE exposures (
				name TEXT PRIMARY KEY,
				kind TEXT NOT NULL,
				hostname TEXT NOT NULL,
				port INTEGER NOT NULL
			) STRICT
		`
	),
	// An exposure is desired state: a removal is saved as `removing` before any external change, and today's rows stay published.
	'0002_exposure_state': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`ALTER TABLE exposures ADD COLUMN state TEXT NOT NULL DEFAULT 'active'`
	),
	// What listened on the port when it was published, as the worker's inventory named it; empty only for a row saved before Deploy recorded owners.
	'0003_exposure_owner': Effect.flatMap(SqlClient.SqlClient, sql => sql`ALTER TABLE exposures ADD COLUMN owner TEXT`),
	// Every exposure is public and names its owner. A public row without one stops the migration rather than losing its address.
	'0004_public_exposures': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE public_exposures (
			name TEXT PRIMARY KEY,
			hostname TEXT NOT NULL,
			port INTEGER NOT NULL,
			state TEXT NOT NULL,
			owner TEXT NOT NULL
		) STRICT`
		yield* sql`INSERT INTO public_exposures (name, hostname, port, state, owner)
			SELECT name, hostname, port, state, owner FROM exposures WHERE kind = 'public'`
		yield* sql`DROP TABLE exposures`
		yield* sql`ALTER TABLE public_exposures RENAME TO exposures`
		// Kept the versions of Deploy's own alert tables, which are gone: its alerts are the runtime's notifications.
		yield* sql`DROP TABLE IF EXISTS alerts_migrations`
	})
}
