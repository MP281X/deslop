import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	// Every table is keyed by series, then time, so a range reads one span of the key.
	'0010_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// Each kind of reading carries how long it was measured.
		yield* sql`
			CREATE TABLE samples (
				step INTEGER NOT NULL,
				since INTEGER NOT NULL,
				time INTEGER NOT NULL,
				cpu REAL,
				memoryTotal REAL NOT NULL,
				memoryUsed REAL NOT NULL,
				storageUsed REAL,
				appsCoverage INTEGER NOT NULL DEFAULT 0,
				cpuCoverage INTEGER NOT NULL DEFAULT 0,
				memoryCoverage INTEGER NOT NULL DEFAULT 0,
				storageCoverage INTEGER NOT NULL DEFAULT 0,
				PRIMARY KEY (step, since)
			) STRICT
		`
		yield* sql`
			CREATE TABLE app_samples (
				step INTEGER NOT NULL,
				since INTEGER NOT NULL,
				app TEXT NOT NULL,
				cpu REAL,
				memory REAL NOT NULL,
				cpuCoverage INTEGER CHECK (cpuCoverage IS NULL OR cpuCoverage >= 0),
				PRIMARY KEY (step, since, app)
			) STRICT, WITHOUT ROWID
		`
	}),
	// Memory is read every time, so how long it was measured says it for all.
	'0011_one_measured_time': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE samples RENAME COLUMN memoryCoverage TO measured`
		yield* sql`ALTER TABLE samples DROP COLUMN appsCoverage`
		yield* sql`ALTER TABLE samples DROP COLUMN cpuCoverage`
		yield* sql`ALTER TABLE samples DROP COLUMN storageCoverage`
		yield* sql`ALTER TABLE app_samples DROP COLUMN cpuCoverage`
	})
}
