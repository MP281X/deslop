import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_travel_facts': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
			CREATE TABLE travel_facts (
				topic TEXT PRIMARY KEY COLLATE NOCASE,
				fact TEXT NOT NULL
			) STRICT, WITHOUT ROWID
		`
	})
}
