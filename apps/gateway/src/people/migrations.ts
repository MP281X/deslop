import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'

export const peopleMigrations = layerMigrations('people_migrations', {
	'0001_people': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE people (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				standing TEXT NOT NULL CHECK (standing IN ('waiting', 'user', 'refused')),
				askedAt INTEGER NOT NULL,
				decidedAt INTEGER
			) STRICT, WITHOUT ROWID
		`
	})
})
