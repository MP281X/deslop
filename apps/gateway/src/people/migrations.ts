import {Effect, Layer} from 'effect'

import {Migrator, SqlClient} from 'effect/sql'

export const peopleMigrations = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			// People start empty: GITHUB_ADMINS and the tailnet owner are let in without a row, and everyone else asks again.
			'0001_people': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT NOT NULL, fullName TEXT, since INTEGER, status TEXT, tailnet INTEGER NOT NULL, requestedAt INTEGER) STRICT`
				// A tailnet user stays the GitHub account it was first resolved to.
				yield* sql`CREATE TABLE tailnet_bindings (tailnetId TEXT PRIMARY KEY, userId TEXT NOT NULL) STRICT`
			})
		}),
		table: 'members_migrations'
	})
)
