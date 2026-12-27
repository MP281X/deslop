import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE travel_facts (
				topic TEXT PRIMARY KEY COLLATE NOCASE,
				fact TEXT NOT NULL
			) STRICT, WITHOUT ROWID
		`
	})
}
