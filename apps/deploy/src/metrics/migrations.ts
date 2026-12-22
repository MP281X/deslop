import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	// Keyed by series, then time, so a range reads one span of the key; its rows carry the apps' JSON, too wide for WITHOUT ROWID.
	'0001_metrics': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE samples (
				step INTEGER NOT NULL,
				since INTEGER NOT NULL,
				time INTEGER NOT NULL,
				cpu REAL,
				memoryTotal REAL NOT NULL,
				memoryUsed REAL NOT NULL,
				storageUsed REAL,
				apps TEXT,
				PRIMARY KEY (step, since)
			) STRICT
		`
	),
	'0002_app_samples': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE app_samples (
				step INTEGER NOT NULL,
				since INTEGER NOT NULL,
				app TEXT NOT NULL,
				cpu REAL,
				memory REAL NOT NULL,
				PRIMARY KEY (step, since, app)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`
			INSERT INTO app_samples (step, since, app, cpu, memory)
			SELECT samples.step, samples.since,
				json_extract(app.value, '$.id'), json_extract(app.value, '$.cpu'), json_extract(app.value, '$.memory')
			FROM samples, json_each(samples.apps) app
		`
		yield* sql`ALTER TABLE samples DROP COLUMN apps`
		yield* sql`DELETE FROM app_samples WHERE step = 1000`
		yield* sql`DELETE FROM samples WHERE step = 1000`
	}),
	// Each kind of reading carries how long it was measured; an older point counts its whole span for what it holds, as it was averaged before.
	'0003_coverage': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* Effect.forEach(
			['appsCoverage', 'cpuCoverage', 'memoryCoverage', 'storageCoverage'],
			column => sql`ALTER TABLE samples ADD COLUMN ${sql(column)} INTEGER NOT NULL DEFAULT 0`,
			{concurrency: 1}
		)
		yield* sql`
			UPDATE samples SET
				memoryCoverage = time - since + 1000,
				cpuCoverage = CASE WHEN cpu IS NULL THEN 0 ELSE time - since + 1000 END,
				storageCoverage = CASE WHEN storageUsed IS NULL THEN 0 ELSE time - since + 1000 END,
				appsCoverage = CASE
					WHEN EXISTS (SELECT 1 FROM app_samples a WHERE a.step = samples.step AND a.since = samples.since)
					THEN time - since + 1000 ELSE 0 END
		`
	}),
	'0004_process_samples': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE process_samples (
				app TEXT NOT NULL,
				time INTEGER NOT NULL,
				processes TEXT NOT NULL,
				PRIMARY KEY (app, time)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX process_samples_time ON process_samples (time)`
	}),
	'0005_app_cpu_coverage': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`ALTER TABLE app_samples ADD COLUMN cpuCoverage INTEGER CHECK (cpuCoverage IS NULL OR cpuCoverage >= 0)`
	),
	'0006_process_hours': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE process_hours (
				app TEXT NOT NULL,
				hour INTEGER NOT NULL,
				name TEXT NOT NULL,
				detail TEXT NOT NULL,
				time INTEGER NOT NULL,
				readings INTEGER NOT NULL,
				cpu REAL NOT NULL,
				unread INTEGER NOT NULL,
				memory REAL NOT NULL,
				PRIMARY KEY (app, hour, name, detail)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX process_hours_time ON process_hours (hour)`
	}),
	// Each listed workload's disk space beside the series' points, kept like its CPU and memory.
	'0007_app_storage': Effect.flatMap(
		SqlClient.SqlClient,
		sql => sql`
			CREATE TABLE app_storage (
				step INTEGER NOT NULL,
				since INTEGER NOT NULL,
				app TEXT NOT NULL,
				used REAL NOT NULL CHECK (used >= 0),
				PRIMARY KEY (step, since, app)
			) STRICT, WITHOUT ROWID
		`
	),
	// An hour's chart draws a process's peak each minute, so its history keeps that peak rather than every reading; the ten days of hourly totals had no reader left.
	'0008_process_minutes': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE process_minutes (
				app TEXT NOT NULL,
				minute INTEGER NOT NULL,
				processes TEXT NOT NULL,
				PRIMARY KEY (app, minute)
			) STRICT, WITHOUT ROWID
		`
		// Only keys and labels taken from the executable may be published; the oldest rows took theirs from command arguments. A damaged reading or process is left behind alone, as is one with a number no process reaches and a history frame could not carry.
		// `key` would name json_each's own column, the process's place in the reading.
		yield* sql`
			INSERT INTO process_minutes (app, minute, processes)
			SELECT app, minute, json_group_array(json_patch('{}', json_object(
				'cpu', cpu, 'key', track, 'label', json(label), 'memory', memory, 'parentKey', parentKey, 'time', time)))
			FROM (
				SELECT app, (at - 1) / 60000 AS minute, process ->> '$.key' AS track,
					process -> '$.label' AS label, MAX(process ->> '$.cpu') AS cpu,
					MAX(process ->> '$.memory') AS memory, MIN(process ->> '$.parentKey') AS parentKey, MAX(at) AS time
				FROM (
					SELECT s.app, s.time AS at, CASE WHEN j.type = 'object' THEN j.value END AS process
					FROM process_samples s, json_each(CASE WHEN json_valid(s.processes) THEN s.processes ELSE '[]' END) j
				)
				WHERE process ->> '$.key' GLOB 'executable:*'
					AND json_type(process, '$.key') = 'text'
					AND json_type(process, '$.label.name') = 'text'
					AND json_type(process, '$.label.detail') = 'text'
					AND json_type(process, '$.memory') IN ('integer', 'real')
					AND process ->> '$.memory' BETWEEN 0 AND 1e15
					AND COALESCE(json_type(process, '$.cpu'), 'null') IN ('integer', 'real', 'null')
					AND COALESCE(process ->> '$.cpu', 0) BETWEEN 0 AND 1e9
					AND COALESCE(json_type(process, '$.parentKey'), 'null') IN ('text', 'null')
				GROUP BY app, minute, track
			)
			GROUP BY app, minute
		`
		yield* sql`DROP TABLE process_samples`
		yield* sql`DROP TABLE process_hours`
	}),
	// The list's rows carry each program's memory now, so nothing reads a process's past minutes.
	'0009_drop_process_minutes': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE process_minutes`
	})
}
