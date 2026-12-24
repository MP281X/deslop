import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL, symbol TEXT NOT NULL, count INTEGER NOT NULL) STRICT`
		yield* sql`INSERT INTO items (id, name, symbol, count) VALUES ('first', 'First item', 'doc.text', 3), ('second', 'Second item', 'envelope', 5)`
	})
}
