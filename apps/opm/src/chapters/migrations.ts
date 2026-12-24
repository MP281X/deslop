import {Clock, Effect} from 'effect'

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
	}),
	// The phones move to the shared `notification_devices`. A chapter still being announced goes on under its new time, told only to the phones it had not reached.
	'0008_shared_notifications': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = yield* Clock.currentTimeMillis
		yield* sql`
			INSERT INTO notification_devices (token, receipts)
			SELECT lower(token), (
				SELECT json_group_array(json_object(
					'at', ${now},
					'id', series || ':' || iif(number = CAST(number AS INTEGER), CAST(number AS INTEGER), number),
					'level', 'active', 'open', json('false'), 'print', ''
				)) FROM chapters WHERE notified = 0 AND NOT EXISTS (
					SELECT 1 FROM deliveries WHERE deliveries.series = chapters.series AND deliveries.number = chapters.number
						AND lower(deliveries.token) = lower(devices.token) AND done = 0
				)
			) FROM devices WHERE kind = 'alert' AND bundle = 'xyz.mp281x.opm' GROUP BY lower(token)
		`
		yield* sql`DROP TABLE deliveries`
		yield* sql`DROP TABLE devices`
		yield* sql`ALTER TABLE chapters ADD COLUMN announcedAt INTEGER`
		yield* sql`UPDATE chapters SET announcedAt = ${now} WHERE notified = 0`
		yield* sql`ALTER TABLE chapters DROP COLUMN notified`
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
