import {Effect, Layer} from 'effect'

import {SqlClient} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'

export const chapterMigrations = layerMigrations('chapters_migrations', {
	'0011_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE chapters (
				series TEXT NOT NULL,
				number REAL NOT NULL,
				title TEXT NOT NULL,
				pages TEXT NOT NULL,
				source TEXT NOT NULL,
				postedAt REAL,
				announcedAt INTEGER,
				PRIMARY KEY (series, number)
			) STRICT
		`
		yield* sql`CREATE TABLE source_rests (kind TEXT PRIMARY KEY NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`
		yield* sql`CREATE TABLE gone_pages (src TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID`
	})
})

// The reading ledger points at the chapters, so it runs after theirs.
export const readingMigrations = Layer.provide(
	layerMigrations('reading_migrations', {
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
	}),
	chapterMigrations
)
