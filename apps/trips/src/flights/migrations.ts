import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0017_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// One service with everyone on it. A deleted one waits, hidden, until its Undo can no longer arrive.
		yield* sql`
			CREATE TABLE flights (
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
				travellers TEXT NOT NULL DEFAULT '[]',
				mode TEXT NOT NULL DEFAULT 'flight',
				deleteAt INTEGER
			) STRICT
		`
		yield* sql`CREATE INDEX flights_by_deletion ON flights (deleteAt) WHERE deleteAt IS NOT NULL`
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
			CREATE TABLE flight_documents (
				flightId TEXT NOT NULL,
				documentId TEXT NOT NULL,
				PRIMARY KEY (flightId, documentId)
			) STRICT, WITHOUT ROWID
		`
		// Only the receipt and content fingerprint survive a retry, never a second ticket.
		yield* sql`
			CREATE TABLE import_receipts (
				id TEXT PRIMARY KEY,
				owner TEXT NOT NULL,
				fingerprint TEXT NOT NULL,
				result TEXT NOT NULL
			) STRICT, WITHOUT ROWID
		`
	})
}
