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
	}),
	'0002_roles': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE roles (
				person TEXT NOT NULL,
				app TEXT NOT NULL,
				role TEXT NOT NULL CHECK (role IN ('use', 'admin')),
				PRIMARY KEY (person, app)
			) STRICT, WITHOUT ROWID
		`
		// Whoever was approved could use every app there was, and still can.
		yield* sql`
			INSERT INTO roles (person, app, role)
			SELECT people.id, apps.column1, 'use'
			FROM people, (VALUES ('opm'), ('portfolio'), ('purcit-in-ostarie'), ('signal'), ('stash'), ('trips')) AS apps
			WHERE people.standing = 'user'
		`
	})
})
