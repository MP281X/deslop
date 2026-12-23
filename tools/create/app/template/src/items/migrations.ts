import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE items (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				line TEXT NOT NULL,
				body TEXT NOT NULL
			) STRICT
		`
		yield* sql`
			INSERT INTO items (id, title, line, body) VALUES
				('first', 'First item', 'Example entry', 'This item is served by template-app.'),
				('second', 'Second item', 'Example entry', 'This item has its own link.')
		`
	})
}
