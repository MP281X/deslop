import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	// Every table is keyed by series, then time, so a range reads one span of the key.
	'0009_baseline': Effect.gen(function* () {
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
		// Each listed workload's disk space beside the series' points, kept like its CPU and memory.
		yield* sql`
			CREATE TABLE app_storage (
				step INTEGER NOT NULL,
				since INTEGER NOT NULL,
				app TEXT NOT NULL,
				used REAL NOT NULL CHECK (used >= 0),
				PRIMARY KEY (step, since, app)
			) STRICT, WITHOUT ROWID
		`
	}),
	// Nothing reads each workload's disk space any more; the machine's own stays with its samples.
	'0010_no_app_storage': Effect.flatMap(SqlClient.SqlClient, sql => sql`DROP TABLE app_storage`)
}
