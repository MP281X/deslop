import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0001_service_alerts': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE alert_devices (token TEXT PRIMARY KEY, bundle TEXT NOT NULL, sessionId TEXT) STRICT`
		yield* sql`CREATE TABLE service_alerts (
			token TEXT NOT NULL REFERENCES alert_devices(token) ON DELETE CASCADE,
			item TEXT NOT NULL, stoppedAt INTEGER NOT NULL, PRIMARY KEY (token, item)
		) STRICT, WITHOUT ROWID`
	}),
	// Deploy's alerts moved to the runtime's notifications, whose phones register again under its own table; these devices and receipts name nothing it reads.
	'0002_runtime_notifications': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE service_alerts`
		yield* sql`DROP TABLE alert_devices`
	})
}
