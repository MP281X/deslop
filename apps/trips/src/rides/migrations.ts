import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0025_baseline': Effect.gen(function* () {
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
				rideIds TEXT NOT NULL DEFAULT '[]'
			) STRICT, WITHOUT ROWID
		`
	}),
	// Date status and platform facts on their own, so an answer from one source never certifies an older fact from the other.
	'0026_separate_fact_checks': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			UPDATE rides
			SET live = json_set(
				live,
				'$.statusCheckedAt', coalesce(json_extract(live, '$.statusCheckedAt'), json_extract(live, '$.checkedAt'))
			)
			WHERE live IS NOT NULL AND json_extract(live, '$.checkedAt') IS NOT NULL
		`
		yield* sql`
			UPDATE rides
			SET live = json_set(
				live,
				'$.gateCheckedAt', coalesce(json_extract(live, '$.gateCheckedAt'), json_extract(live, '$.checkedAt'))
			)
			WHERE live IS NOT NULL
				AND json_extract(live, '$.checkedAt') IS NOT NULL
				AND json_extract(live, '$.departureGate') IS NOT NULL
		`
	})
}
