import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE lookups (month TEXT PRIMARY KEY, calls INTEGER NOT NULL) STRICT`
	})
}
