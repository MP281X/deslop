import {Array, DateTime, Effect, Option, Schema, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {serviceOf} from './bookings.ts'
// The push tables that name a flight; `requests` is dropped by push's own migrations, so nothing in it moves.
const PUSH_TABLES = ['activities', 'sent_alerts', 'deliveries']

// What migration 0005 reads of a flight saved when each ticket was a row of its own.
class LegacyFlight extends Schema.Class<LegacyFlight, {readonly brand: unique symbol}>('trips/LegacyFlight')({
	airlineCode: Schema.String,
	departs: Schema.DateTimeUtcFromMillis,
	id: Schema.String,
	number: Schema.String,
	origin: Schema.String,
	timeZone: Schema.String
}) {}

export const migrations = {
	'0001_bookings': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE flights (
				id TEXT PRIMARY KEY,
				status TEXT NOT NULL,
				airline TEXT NOT NULL,
				airlineCode TEXT NOT NULL,
				number TEXT NOT NULL,
				"from" TEXT NOT NULL,
				"to" TEXT NOT NULL,
				departs INTEGER NOT NULL,
				arrives INTEGER NOT NULL,
				boardingAt INTEGER,
				boardingGroup TEXT,
				confirmation TEXT,
				seat TEXT,
				live TEXT
			) STRICT
		`
		yield* sql`
			CREATE TABLE trains (
				id TEXT PRIMARY KEY,
				status TEXT NOT NULL,
				operator TEXT NOT NULL,
				operatorName TEXT NOT NULL,
				number TEXT NOT NULL,
				"from" TEXT NOT NULL,
				"to" TEXT NOT NULL,
				departs INTEGER NOT NULL,
				arrives INTEGER NOT NULL,
				coach TEXT,
				confirmation TEXT,
				seat TEXT,
				live TEXT
			) STRICT
		`
		yield* sql`
			CREATE TABLE stays (
				id TEXT PRIMARY KEY,
				status TEXT NOT NULL,
				name TEXT NOT NULL,
				place TEXT NOT NULL,
				checkIn INTEGER NOT NULL,
				checkOut INTEGER NOT NULL,
				confirmation TEXT
			) STRICT
		`
	}),
	'0002_timetable': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE trains DROP COLUMN operatorName`
		yield* sql`ALTER TABLE trains ADD COLUMN service TEXT NOT NULL DEFAULT ''`
		yield* sql`ALTER TABLE trains ADD COLUMN stops TEXT NOT NULL DEFAULT '[]'`
		yield* sql`UPDATE trains SET service = number`
	}),
	'0003_no_trains': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`DROP TABLE trains`
	}),
	'0004_no_stays': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`DROP TABLE stays`
	}),
	// A flight is one service with everyone on it: each row becomes one traveller holding its seat, group, code and status, a field it lacks left out as the JSON leaves out an absent one; rows of the same service join the first saved, and the push records of a joined row follow it.
	'0005_travellers': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE flights ADD COLUMN travellers TEXT NOT NULL DEFAULT '[]'`
		yield* sql`
			UPDATE flights
			SET travellers = json_array(
				json_patch(
					'{}',
					json_object('boardingGroup', boardingGroup, 'confirmation', confirmation, 'seat', seat, 'status', status)
				)
			)
		`
		const rows = yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: LegacyFlight,
			execute: () =>
				sql`
					SELECT id, airlineCode, number, departs,
						coalesce(json_extract("from", '$.code'), json_extract("from", '$.name')) AS origin,
						json_extract("from", '$.timeZone') AS timeZone
					FROM flights ORDER BY rowid
				`
		})()
		// Push keeps its own tables, made after this on a new database; on an old one they still name the row `bookingId`.
		const pushed = Array.isReadonlyArrayNonEmpty(
			yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'activities'`
		)
		if (pushed) {
			// A running activity opens a booking link the app no longer reads, and its link cannot change, so it ends: its channel is retired and the next round starts the flight's leg afresh.
			yield* sql`
				INSERT INTO retirements (channel, bundle, props, retiredAt)
				SELECT channel, bundle, props, ${DateTime.toEpochMillis(yield* DateTime.now)} FROM activities WHERE endedAt IS NULL
				ON CONFLICT (channel) DO NOTHING
			`
			yield* sql`DELETE FROM activities WHERE endedAt IS NULL`
		}
		yield* Effect.forEach(
			Array.reduce(
				rows,
				{joined: Array.empty<{id: string; into: string}>(), kept: Array.empty<LegacyFlight>()},
				(state, row) =>
					pipe(
						state.kept,
						Array.findFirst(kept => serviceOf(kept) === serviceOf(row)),
						Option.match({
							// oxlint-disable-next-line @deslop/lint/no-accumulating-copy -- Migration 0005 retains the first legacy row for each service in its original query order.
							onNone: () => ({...state, kept: [...state.kept, row]}),
							// oxlint-disable-next-line @deslop/lint/no-accumulating-copy -- Migration 0005 replays joins in legacy booking order to preserve traveller precedence.
							onSome: into => ({...state, joined: [...state.joined, {id: row.id, into: into.id}]})
						})
					)
			).joined,
			Effect.fnUntraced(function* (pair) {
				yield* sql`
						UPDATE flights SET
							travellers = (
								SELECT json_group_array(json(value)) FROM (
									SELECT item.value FROM flights AS joined, json_each(joined.travellers) AS item
									WHERE joined.id IN (${pair.into}, ${pair.id}) ORDER BY joined.id = ${pair.id}, item.key
								)
							),
							boardingAt = coalesce(boardingAt, (SELECT boardingAt FROM flights WHERE id = ${pair.id}))
						WHERE id = ${pair.into}
					`
				yield* sql`DELETE FROM flights WHERE id = ${pair.id}`
				if (!pushed) return
				// A record both rows hold keeps the later time either was sent, so an alert the joined row received last still reads as the latest and is not sent again.
				yield* sql`
						UPDATE sent_alerts SET sentAt = max(sentAt, coalesce((
							SELECT max(joined.sentAt) FROM sent_alerts AS joined
							WHERE joined.bookingId = ${pair.id} AND joined.category = sent_alerts.category AND joined.value IS sent_alerts.value
						), sentAt))
						WHERE bookingId = ${pair.into}
					`
				yield* sql`
						UPDATE deliveries SET sentAt = max(sentAt, coalesce((
							SELECT max(joined.sentAt) FROM deliveries AS joined
							WHERE joined.bookingId = ${pair.id} AND joined.category = deliveries.category AND joined.value IS deliveries.value
								AND joined.token = deliveries.token
						), sentAt))
						WHERE bookingId = ${pair.into}
					`
				// Every other record moves to the flight it joined unless that flight holds its like already, as an ended activity for the same leg and app.
				yield* Effect.forEach(
					PUSH_TABLES,
					table => sql`UPDATE OR IGNORE ${sql(table)} SET bookingId = ${pair.into} WHERE bookingId = ${pair.id}`,
					{concurrency: 1, discard: true}
				)
				yield* Effect.forEach(PUSH_TABLES, table => sql`DELETE FROM ${sql(table)} WHERE bookingId = ${pair.id}`, {
					concurrency: 1,
					discard: true
				})
			}),
			{concurrency: 1, discard: true}
		)
		yield* sql`ALTER TABLE flights DROP COLUMN seat`
		yield* sql`ALTER TABLE flights DROP COLUMN boardingGroup`
		yield* sql`ALTER TABLE flights DROP COLUMN confirmation`
		yield* sql`ALTER TABLE flights DROP COLUMN status`
	}),
	// The trip from home to each airport, saved once for the airport, which sets when to leave.
	'0006_travel_times': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE TABLE travel_times (airport TEXT PRIMARY KEY, minutes INTEGER NOT NULL) STRICT, WITHOUT ROWID`
	}),
	// Each traveller says whether a boarding pass was read for them; one saved before held a pass by the rule Trips used until now, a seat on a flight a pass gave its boarding time.
	'0007_boarding_passes': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
			UPDATE flights SET travellers = (
				SELECT json_group_array(json(value)) FROM (
					SELECT json_set(
						item.value,
						'$.boardingPass',
						json(iif(flights.boardingAt IS NOT NULL AND json_type(item.value, '$.seat') IS NOT NULL, 'true', 'false'))
					) AS value
					FROM json_each(flights.travellers) AS item ORDER BY item.key
				)
			)
		`
	}),
	// Trains come back as legs beside flights; every row saved until now flies.
	'0008_modes': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`ALTER TABLE flights ADD COLUMN mode TEXT NOT NULL DEFAULT 'flight'`
	}),
	// Driving time to an airport or station at the start of a day is no longer tracked.
	'0009_no_travel_times': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`DROP TABLE travel_times`
	}),
	// Original ticket PDFs and images kept per leg so QR codes and passes stay accessible.
	'0010_booking_documents': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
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
	}),
	// A ticket added twice was kept twice: each leg keeps the first copy, and the later copies go.
	'0011_one_copy_per_document': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const first = sql.literal(
			'SELECT kept.id FROM documents AS kept WHERE kept.mime = copy.mime AND kept.data = copy.data ORDER BY kept.addedAt, kept.id LIMIT 1'
		)
		yield* sql`
			INSERT OR IGNORE INTO flight_documents (flightId, documentId)
			SELECT link.flightId, (${first}) FROM flight_documents AS link JOIN documents AS copy ON copy.id = link.documentId
		`
		yield* sql`DELETE FROM flight_documents WHERE documentId IN (SELECT copy.id FROM documents AS copy WHERE copy.id <> (${first}))`
		yield* sql`DELETE FROM documents WHERE id NOT IN (SELECT documentId FROM flight_documents)`
	}),
	// A train's category was read as printed, spaces and all: "R V" is RV.
	'0012_train_categories': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`UPDATE flights SET airlineCode = REPLACE(airlineCode, ' ', '') WHERE mode = 'train'`
	}),
	// Only the receipt and content fingerprint survive a retry, never a second ticket.
	'0013_import_receipts': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE TABLE import_receipts (
			id TEXT PRIMARY KEY, owner TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL
		) STRICT, WITHOUT ROWID`
	}),
	// A train goes straight from where it is boarded to where it is left, so the calls between that train tracking kept in each report go.
	'0014_no_stops': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
			UPDATE flights SET live = json_remove(live, '$.stops')
			WHERE live IS NOT NULL AND json_type(live, '$.stops') IS NOT NULL
		`
	}),
	// A deleted train waits, hidden, until its Undo can no longer arrive.
	'0015_deletions': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE flights ADD COLUMN deleteAt INTEGER`
		yield* sql`CREATE INDEX flights_by_deletion ON flights (deleteAt) WHERE deleteAt IS NOT NULL`
	}),
	// No screen names the platform a train arrives at.
	'0016_no_arrival_platform': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
			UPDATE flights SET live = json_remove(live, '$.arrivalPlatform')
			WHERE live IS NOT NULL AND json_type(live, '$.arrivalPlatform') IS NOT NULL
		`
	}),
	// A share is no longer taken back, so its receipt keeps only what a retry needs.
	'0017_plain_receipts': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
			UPDATE import_receipts SET result = json_remove(result, '$.attached', '$.linked', '$.served', '$.undone')
		`
	})
}
