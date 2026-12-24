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
	}),
	// A deleted service is gone at once, with its links and the files only it had: nothing waits for an Undo.
	'0018_no_waiting_deletions': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DELETE FROM flight_documents WHERE flightId IN (SELECT id FROM flights WHERE deleteAt IS NOT NULL)`
		yield* sql`DELETE FROM documents WHERE id NOT IN (SELECT documentId FROM flight_documents)`
		yield* sql`DELETE FROM flights WHERE deleteAt IS NOT NULL`
		yield* sql`DROP INDEX flights_by_deletion`
		yield* sql`ALTER TABLE flights DROP COLUMN deleteAt`
	}),
	// One person travels, so a service holds one reservation and no names; a train saved before coaches were kept, as "7 9A" in its seat, gets the two apart at the last space.
	'0019_one_reservation': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			ALTER TABLE flights ADD COLUMN reservation TEXT NOT NULL DEFAULT '{"boardingPass":false,"status":"confirmed"}'
		`
		yield* sql`
			UPDATE flights SET reservation = json_remove(travellers -> '$[0]', '$.name') WHERE json_array_length(travellers) > 0
		`
		yield* sql`
			UPDATE flights SET reservation = json_set(
				reservation,
				'$.coach', trim(rtrim(reservation ->> '$.seat', replace(reservation ->> '$.seat', ' ', ''))),
				'$.seat', substr(
					reservation ->> '$.seat',
					length(rtrim(reservation ->> '$.seat', replace(reservation ->> '$.seat', ' ', ''))) + 1
				)
			)
			WHERE mode = 'train' AND reservation ->> '$.coach' IS NULL AND instr(reservation ->> '$.seat', ' ') > 0
		`
		yield* sql`ALTER TABLE flights DROP COLUMN travellers`
	}),
	// A report keeps only what a screen or an alert reads, and a share's answer no revision of the board.
	'0020_plain_reports': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`UPDATE flights SET live = json_remove(live, '$.aircraft', '$.takeoffActual') WHERE live IS NOT NULL`
		yield* sql`UPDATE import_receipts SET result = json_remove(result, '$.cut')`
	}),
	// A share keeps only its answer: one person shares, under ids the phone makes.
	'0021_import_answers': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE import_receipts ADD COLUMN unmatchedCancellations INTEGER NOT NULL DEFAULT 0`
		yield* sql`UPDATE import_receipts SET unmatchedCancellations = result ->> '$.receipt.unmatchedCancellations'`
		yield* sql`ALTER TABLE import_receipts DROP COLUMN owner`
		yield* sql`ALTER TABLE import_receipts DROP COLUMN fingerprint`
		yield* sql`ALTER TABLE import_receipts DROP COLUMN result`
	}),
	// A flight, a train and a bus are each a ride.
	'0022_rides': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE flights RENAME TO rides`
		yield* sql`ALTER TABLE flight_documents RENAME TO ride_documents`
		yield* sql`ALTER TABLE ride_documents RENAME COLUMN flightId TO rideId`
	})
}
