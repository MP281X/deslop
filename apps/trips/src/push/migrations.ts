import {DateTime, Effect} from 'effect'

import {SqlClient} from 'effect/sql'

// One statement per SQL call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0001_push': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE devices (
				bundle TEXT NOT NULL,
				kind TEXT NOT NULL,
				token TEXT NOT NULL,
				PRIMARY KEY (bundle, kind)
			) STRICT, WITHOUT ROWID
		`
		// A channel is one activity's: every update and its end go through it.
		yield* sql`
			CREATE TABLE activities (
				channel TEXT PRIMARY KEY,
				bookingId TEXT NOT NULL,
				leg TEXT NOT NULL,
				bundle TEXT NOT NULL,
				startedAt INTEGER NOT NULL,
				endedAt INTEGER,
				props TEXT NOT NULL,
				UNIQUE (bookingId, leg, bundle)
			) STRICT
		`
		yield* sql`
			CREATE TABLE sent_alerts (
				bookingId TEXT NOT NULL,
				key TEXT NOT NULL,
				sentAt INTEGER NOT NULL,
				PRIMARY KEY (bookingId, key)
			) STRICT, WITHOUT ROWID
		`
	}),
	'0002_alert_records': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE sent_alerts RENAME TO packed_alerts`
		yield* sql`CREATE TABLE sent_alerts (bookingId TEXT NOT NULL, category TEXT NOT NULL, value TEXT, sentAt INTEGER NOT NULL) STRICT`
		yield* sql`INSERT INTO sent_alerts (bookingId, category, value, sentAt) SELECT bookingId, CASE WHEN instr(key, ':') = 0 THEN key ELSE substr(key, 1, instr(key, ':') - 1) END, CASE WHEN instr(key, ':') = 0 THEN NULL ELSE substr(key, instr(key, ':') + 1) END, sentAt FROM packed_alerts`
		yield* sql`DROP TABLE packed_alerts`
		yield* sql`CREATE UNIQUE INDEX alert_value ON sent_alerts (bookingId, category, value) WHERE value IS NOT NULL`
		yield* sql`CREATE UNIQUE INDEX alert_once ON sent_alerts (bookingId, category) WHERE value IS NULL`
	}),
	'0003_requests': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE TABLE requests (bookingId TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`
	}),
	'0004_device_delivery': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE devices RENAME TO old_devices`
		yield* sql`CREATE TABLE devices (token TEXT PRIMARY KEY, bundle TEXT NOT NULL, kind TEXT NOT NULL) STRICT, WITHOUT ROWID`
		yield* sql`INSERT INTO devices SELECT token, bundle, kind FROM old_devices`
		yield* sql`DROP TABLE old_devices`
		yield* sql`CREATE TABLE deliveries (bookingId TEXT NOT NULL, category TEXT NOT NULL, value TEXT, sentAt INTEGER NOT NULL, token TEXT NOT NULL) STRICT`
		yield* sql`CREATE UNIQUE INDEX delivery_value ON deliveries (bookingId, category, value, token) WHERE value IS NOT NULL`
		yield* sql`CREATE UNIQUE INDEX delivery_once ON deliveries (bookingId, category, token) WHERE value IS NULL`
	}),
	// A round reads one booking's receipts in the order they were sent; neither partial unique index covers that read.
	'0005_receipt_order': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE INDEX delivery_order ON deliveries (bookingId, sentAt)`
		yield* sql`CREATE INDEX alert_order ON sent_alerts (bookingId, sentAt)`
	}),
	// Channels still to end or delete; every activity ended before it had its channel deleted already.
	'0006_retirements': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
			CREATE TABLE retirements (
				channel TEXT PRIMARY KEY,
				bundle TEXT NOT NULL,
				props TEXT,
				retiredAt INTEGER NOT NULL
			) STRICT, WITHOUT ROWID
		`
	}),
	// Trains left, and their props no longer decode: a train's activity becomes a channel that is only deleted, and a train's retirement still deletes its channel without sending the end.
	'0007_no_trains': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`UPDATE retirements SET props = NULL WHERE json_extract(props, '$.kind') = 'train'`
		yield* sql`
			INSERT INTO retirements (channel, bundle, props, retiredAt)
			SELECT channel, bundle, NULL, ${now} FROM activities WHERE json_extract(props, '$.kind') = 'train'
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities WHERE json_extract(props, '$.kind') = 'train'`
	}),
	// Baggage belts left, and a belt's alert records name a category that no longer decodes.
	'0008_no_belts': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DELETE FROM sent_alerts WHERE category = 'belt'`
		yield* sql`DELETE FROM deliveries WHERE category = 'belt'`
	}),
	// Trips holds only flights, so each table names the flight its rows belong to.
	'0009_flight_ids': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE activities RENAME COLUMN bookingId TO flightId`
		yield* sql`ALTER TABLE sent_alerts RENAME COLUMN bookingId TO flightId`
		yield* sql`ALTER TABLE deliveries RENAME COLUMN bookingId TO flightId`
		// Live Activities start only by themselves, so nothing reads when one was asked for.
		yield* sql`DROP TABLE requests`
	}),
	// A token names the iPhone it belongs to, and an activity the iPhone it runs on. Older tokens never said, so they go, and each app registers both again at its next launch; a running activity is retired, and the next round starts it afresh on a named phone.
	'0010_phones': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`DROP TABLE devices`
		yield* sql`CREATE TABLE devices (token TEXT PRIMARY KEY, bundle TEXT NOT NULL, kind TEXT NOT NULL, phone TEXT NOT NULL) STRICT, WITHOUT ROWID`
		yield* sql`
			INSERT INTO retirements (channel, bundle, props, retiredAt)
			SELECT channel, bundle, props, ${now} FROM activities WHERE endedAt IS NULL
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DROP TABLE activities`
		yield* sql`
			CREATE TABLE activities (
				channel TEXT PRIMARY KEY,
				flightId TEXT NOT NULL,
				leg TEXT NOT NULL,
				bundle TEXT NOT NULL,
				phone TEXT NOT NULL,
				startedAt INTEGER NOT NULL,
				endedAt INTEGER,
				props TEXT NOT NULL,
				UNIQUE (flightId, leg, bundle)
			) STRICT
		`
	}),
	// One activity follows the whole day, and the props of a flight's activity no longer decode: each running one and each whose end is still owed has its channel deleted, and the day's activity starts afresh.
	'0011_day_activities': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = yield* DateTime.now
		yield* sql`UPDATE retirements SET props = NULL`
		yield* sql`
			INSERT INTO retirements (channel, bundle, props, retiredAt)
			SELECT channel, bundle, NULL, ${DateTime.toEpochMillis(now)} FROM activities WHERE endedAt IS NULL
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities`
	}),
	'0012_push_disposition': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// Old receipts still suppress repeats but cannot establish APNs acceptance.
		yield* sql`ALTER TABLE deliveries ADD COLUMN disposition TEXT NOT NULL DEFAULT 'legacy' CHECK (disposition IN ('legacy', 'accepted'))`
		yield* sql`ALTER TABLE sent_alerts ADD COLUMN disposition TEXT NOT NULL DEFAULT 'legacy' CHECK (disposition IN ('legacy', 'accepted'))`
		yield* sql`
			CREATE TABLE abandoned_alerts (
				flightId TEXT NOT NULL,
				category TEXT NOT NULL,
				token TEXT NOT NULL,
				payload TEXT NOT NULL,
				PRIMARY KEY (flightId, category, token)
			) STRICT, WITHOUT ROWID
		`
		// An abandoned update is not the last projection the iPhone received.
		yield* sql`ALTER TABLE activities ADD COLUMN abandonedUpdate TEXT`
	}),
	// Older registrations did not identify a session. They are inactive until the phone registers again.
	'0013_push_sessions': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`ALTER TABLE devices ADD COLUMN registeredAt INTEGER`
		yield* sql`ALTER TABLE devices ADD COLUMN sessionId TEXT`
		yield* sql`UPDATE retirements SET props = NULL`
		yield* sql`
			INSERT INTO retirements (bundle, channel, props, retiredAt)
			SELECT bundle, channel, NULL, ${now} FROM activities WHERE endedAt IS NULL
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities WHERE endedAt IS NULL`
	}),
	// The activity carries the whole day as steps and a line, so no saved frame decodes: each channel is deleted and the day starts afresh. Check-in, plan and leave-now notifications are no longer sent, so their records go.
	'0014_day_line': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`UPDATE retirements SET props = NULL`
		yield* sql`
			INSERT INTO retirements (bundle, channel, props, retiredAt)
			SELECT bundle, channel, NULL, ${now} FROM activities WHERE endedAt IS NULL
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities`
		yield* Effect.forEach(
			['sent_alerts', 'deliveries', 'abandoned_alerts'],
			table => sql`DELETE FROM ${sql(table)} WHERE category IN ('checkin', 'closing', 'plan', 'leave')`,
			{concurrency: 1, discard: true}
		)
	}),
	// The day lost its leave step, and a frame that drew it no longer decodes: its channel is deleted and the day starts afresh.
	'0015_no_leave_step': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`
			UPDATE retirements SET props = NULL
			WHERE EXISTS (SELECT 1 FROM json_tree(retirements.props) WHERE value = 'car.fill')
		`
		yield* sql`
			INSERT INTO retirements (bundle, channel, props, retiredAt)
			SELECT bundle, channel, NULL, ${now} FROM activities
			WHERE endedAt IS NULL AND EXISTS (SELECT 1 FROM json_tree(activities.props) WHERE value = 'car.fill')
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities WHERE EXISTS (SELECT 1 FROM json_tree(activities.props) WHERE value = 'car.fill')`
	}),
	// The activity draws each leg's two ends, and a frame saved before it has no legs and no longer decodes: its channel is deleted and the day starts afresh.
	'0016_activity_legs': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`UPDATE retirements SET props = NULL WHERE json_type(props, '$.legs') IS NULL`
		yield* sql`
			INSERT INTO retirements (bundle, channel, props, retiredAt)
			SELECT bundle, channel, NULL, ${now} FROM activities
			WHERE endedAt IS NULL AND json_type(props, '$.legs') IS NULL
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities WHERE json_type(props, '$.legs') IS NULL`
	}),
	// The activity tells one moment at a time, from what each leg says before it leaves and on board, so every saved frame is outdated: each channel is deleted and the day starts afresh.
	'0017_activity_moments': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* sql`UPDATE retirements SET props = NULL`
		yield* sql`
			INSERT INTO retirements (bundle, channel, props, retiredAt)
			SELECT bundle, channel, NULL, ${now} FROM activities WHERE endedAt IS NULL
			ON CONFLICT (channel) DO NOTHING
		`
		yield* sql`DELETE FROM activities`
	}),
	// Each phone's own receipts say what it was told, so nothing writes or reads an alert sent to every phone or one given up on.
	'0018_deliveries_only': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE sent_alerts`
		yield* sql`DROP TABLE abandoned_alerts`
	})
}
