import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0008_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE chapters (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				title TEXT NOT NULL,
				pages TEXT NOT NULL,
				revisedAt REAL,
				source TEXT NOT NULL,
				postedAt REAL,
				announcedAt INTEGER,
				PRIMARY KEY (series, number)
			) STRICT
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
	),
	// Every place gains the time that names it.
	'0004_places': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE places (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				done INTEGER NOT NULL,
				page INTEGER NOT NULL,
				readAt INTEGER NOT NULL,
				PRIMARY KEY (series, number),
				FOREIGN KEY (series, number) REFERENCES chapters (series, number)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`INSERT INTO places SELECT series, number, done, page, coalesce(readAt, 1) FROM reading`
		yield* sql`DROP TABLE reading`
		yield* sql`ALTER TABLE places RENAME TO reading`
	})
}
