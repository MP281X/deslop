import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0022_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE rides (
				id TEXT PRIMARY KEY,
				airline TEXT NOT NULL,
				airlineCode TEXT NOT NULL,
				number TEXT NOT NULL,
				"from" TEXT NOT NULL,
				"to" TEXT NOT NULL,
				departs INTEGER NOT NULL,
				arrives INTEGER NOT NULL,
				boardingAt INTEGER,
				live TEXT,
				mode TEXT NOT NULL DEFAULT 'flight',
				reservation TEXT NOT NULL DEFAULT '{"boardingPass":false,"status":"confirmed"}'
			) STRICT
		`
		// Original ticket PDFs and images kept per leg so QR codes and passes stay accessible.
		yield* sql`
			CREATE TABLE documents (
				id TEXT PRIMARY KEY,
				mime TEXT NOT NULL,
				data BLOB NOT NULL,
				addedAt INTEGER NOT NULL
			) STRICT
		`
		yield* sql`
			CREATE TABLE ride_documents (
				rideId TEXT NOT NULL,
				documentId TEXT NOT NULL,
				PRIMARY KEY (rideId, documentId)
			) STRICT, WITHOUT ROWID
		`
		// A share's answer, by the id the phone made for it.
		yield* sql`
			CREATE TABLE import_receipts (
				id TEXT PRIMARY KEY,
				unmatchedCancellations INTEGER NOT NULL DEFAULT 0
			) STRICT, WITHOUT ROWID
		`
	}),
	// A cancellation that matches no reservation is refused, so a saved share says nothing more.
	'0023_plain_receipts': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE import_receipts DROP COLUMN unmatchedCancellations`
	}),
	// A station has no code of its own.
	'0024_plain_stations': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			UPDATE rides SET "from" = json_remove("from", '$.code'), "to" = json_remove("to", '$.code')
			WHERE mode = 'train'
		`
	}),
	// A share sent again is answered with the rides it is for; one from before names none.
	'0025_receipt_rides': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE import_receipts ADD COLUMN rideIds TEXT NOT NULL DEFAULT '[]'`
	})
}
