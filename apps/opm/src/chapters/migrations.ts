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
	}),
	'0009_no_revision': Effect.flatMap(SqlClient.SqlClient, sql => sql`ALTER TABLE chapters DROP COLUMN revisedAt`),
	// Until when each kind of source is left alone, so a restart does not ask the sites again.
	'0010_source_rests': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`CREATE TABLE source_rests (kind TEXT PRIMARY KEY NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`
	),
	// The addresses whose host said it has no such page, so it is never asked again.
	'0011_gone_pages': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`CREATE TABLE gone_pages (src TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID`
	)
}

export const readingMigrations = {
	'0004_baseline': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE reading (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				done INTEGER NOT NULL,
				page INTEGER NOT NULL,
				readAt INTEGER NOT NULL,
				PRIMARY KEY (series, number),
				FOREIGN KEY (series, number) REFERENCES chapters (series, number)
			) STRICT, WITHOUT ROWID
		`
	)
}
