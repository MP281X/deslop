import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0007_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE chapters (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				title TEXT NOT NULL,
				pages TEXT NOT NULL,
				notified INTEGER NOT NULL,
				revisedAt REAL,
				source TEXT NOT NULL,
				postedAt REAL,
				PRIMARY KEY (series, number)
			) STRICT
		`
		yield* sql`
			CREATE TABLE devices (
				token TEXT PRIMARY KEY,
				bundle TEXT NOT NULL,
				kind TEXT NOT NULL
			) STRICT, WITHOUT ROWID
		`
		// Recipients are taken when a chapter is saved, so a phone registered later is not one of them.
		yield* sql`
			CREATE TABLE deliveries (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				token TEXT NOT NULL,
				done INTEGER NOT NULL DEFAULT 1,
				PRIMARY KEY (series, number, token)
			) STRICT, WITHOUT ROWID
		`
	})
}

export const readingMigrations = {
	'0003_baseline': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE reading (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				done INTEGER NOT NULL,
				page INTEGER NOT NULL,
				readAt INTEGER,
				PRIMARY KEY (series, number),
				FOREIGN KEY (series, number) REFERENCES chapters (series, number)
			) STRICT, WITHOUT ROWID
		`
	)
}
