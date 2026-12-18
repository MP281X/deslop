import {Number, Array, Duration, Effect, Option, Schema, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient, Statement} from 'effect/sql'

import {
	AppHistory,
	AppStorageHistory,
	MachineSample,
	ProcessHour,
	ProcessSample,
	ProcessTotal,
	Sample
} from './contract.ts'
import {STEPS, retention} from './history.ts'

import {EXECUTABLE_TRACK_PREFIX, INSTANCE_TRACK_PREFIX} from '#inventory/contract.ts'

// The history's tables, as the sampler writes them and the charts read them.
export function makeStore(sql: SqlClient.SqlClient) {
	// Legacy app rows have no CPU coverage; never infer it from the machine. A measured empty app list is distinct from an unread one.
	const joinedSamples = sql`SELECT s.*,
		CASE WHEN COUNT(a.app) = 0 THEN CASE WHEN s.appsCoverage > 0 THEN '[]' END ELSE
			json_group_array(json_patch('{}', json_object('id', a.app, 'cpu', a.cpu, 'cpuCoverage', a.cpuCoverage, 'memory', a.memory)))
		END AS apps,
		(SELECT CASE WHEN COUNT(*) > 0 THEN json_group_array(json_object('id', st.app, 'used', st.used)) END
			FROM ${sql(AppStorageHistory.table)} st WHERE st.step = s.step AND st.since = s.since) AS appStorage
		FROM ${sql(MachineSample.table)} s
		LEFT JOIN ${sql(AppHistory.table)} a ON a.step = s.step AND a.since = s.since`
	// The stored point of each series that a measurement at this time joins.
	const listBuckets = SqlSchema.findAll({
		Request: Sample.fields.time,
		Result: Sample,
		execute: time =>
			sql`${joinedSamples} WHERE ${sql.or(
				Array.map(STEPS, spacing => {
					const step = Duration.toMillis(spacing)
					return sql`(s.step = ${step} AND s.since >= ${Math.floor(time / step) * step} AND s.since < ${Number.increment(Math.floor(time / step)) * step})`
				})
			)} GROUP BY s.step, s.since`
	})
	const saveMachineSamples = SqlSchema.void({
		Request: Schema.NonEmptyArray(MachineSample.insert),
		execute: rows => sql`INSERT OR REPLACE INTO ${sql(MachineSample.table)} ${sql.insert(rows)}`
	})
	const deleteAppSamples = SqlSchema.void({
		Request: Schema.NonEmptyArray(MachineSample.insert),
		execute: rows =>
			Effect.forEach(
				[AppHistory.table, AppStorageHistory.table],
				table =>
					sql`DELETE FROM ${sql(table)} WHERE ${sql.or(
						Array.map(rows, row => sql`(step = ${row.step} AND since = ${row.since})`)
					)}`,
				{concurrency: 1}
			)
	})
	const saveAppSamples = SqlSchema.void({
		Request: Schema.NonEmptyArray(AppHistory.insert),
		execute: rows => sql`INSERT INTO ${sql(AppHistory.table)} ${sql.insert(rows)}`
	})
	const saveAppStorage = SqlSchema.void({
		Request: Schema.NonEmptyArray(AppStorageHistory.insert),
		execute: rows => sql`INSERT INTO ${sql(AppStorageHistory.table)} ${sql.insert(rows)}`
	})
	// Statements of at most 500 rows, well inside SQLite's bound on variables however many apps a backlog holds.
	const saveSamples = Effect.fnUntraced(function* (rows: Array.NonEmptyReadonlyArray<Sample>) {
		const machines = pipe(
			rows,
			Array.map(row => Struct.omit(row, ['apps', 'appStorage'])),
			Array.chunksOf(500)
		)
		yield* Effect.forEach(machines, saveMachineSamples, {concurrency: 1})
		yield* Effect.forEach(machines, deleteAppSamples, {concurrency: 1})
		yield* pipe(
			rows,
			Array.flatMap(row =>
				pipe(
					row.apps,
					Option.getOrElse(Array.empty),
					Array.map(app => ({
						app: app.id,
						cpu: app.cpu,
						cpuCoverage: app.cpuCoverage,
						memory: app.memory,
						since: row.since,
						step: row.step
					}))
				)
			),
			Array.chunksOf(500),
			Effect.forEach(saveAppSamples, {concurrency: 1})
		)
		yield* pipe(
			rows,
			Array.flatMap(row =>
				pipe(
					row.appStorage,
					Option.getOrElse(Array.empty),
					Array.map(app => ({app: app.id, since: row.since, step: row.step, used: app.used}))
				)
			),
			Array.chunksOf(500),
			Effect.forEach(saveAppStorage, {concurrency: 1})
		)
	})
	// One series from a bucket before the range's start: a point covers at most its step, so none that ends inside the range is missed.
	const listSeries = SqlSchema.findAll({
		Request: Schema.Struct({after: Sample.fields.since, step: Sample.fields.step}),
		Result: Sample,
		execute: query =>
			sql`${joinedSamples} WHERE s.step = ${query.step} AND s.since > ${query.after} GROUP BY s.step, s.since ORDER BY s.since`
	})
	const listProcessSamples = SqlSchema.findAll({
		Request: Schema.Struct({
			after: ProcessSample.fields.time,
			app: ProcessSample.fields.app,
			now: ProcessSample.fields.time
		}),
		Result: ProcessSample,
		execute: query =>
			sql`SELECT * FROM ${sql(ProcessSample.table)} WHERE app = ${query.app} AND time > ${query.after} AND time <= ${query.now} ORDER BY time`
	})
	const saveProcessSamples = SqlSchema.void({
		Request: Schema.NonEmptyArray(ProcessSample.insert),
		execute: rows => sql`INSERT OR REPLACE INTO ${sql(ProcessSample.table)} ${sql.insert(rows)}`
	})
	// Aggregate instances before counting readings. One missing CPU delta makes that
	// executable's reading unknown, even when several siblings started together.
	const hour = Duration.toMillis(Duration.hours(1))
	function rawTotals(where: Statement.Fragment) {
		return sql`
			SELECT app, CAST((time - 1) / ${hour} AS INTEGER) AS hour, name, detail,
				MAX(time) AS time, SUM(position = 1) AS readings, TOTAL(cpu) AS cpu,
				SUM(cpu IS NULL) AS unread, TOTAL(memory) AS memory
			FROM (
				SELECT s.app, s.time, j.value ->> '$.label.name' AS name,
					CASE WHEN (j.value ->> '$.key') GLOB ${`${INSTANCE_TRACK_PREFIX}*`} THEN ''
						ELSE j.value ->> '$.label.detail' END AS detail,
					CASE WHEN COUNT(j.value ->> '$.cpu') = COUNT(*) THEN TOTAL(j.value ->> '$.cpu') END AS cpu,
					TOTAL(j.value ->> '$.memory') AS memory,
					ROW_NUMBER() OVER (PARTITION BY s.app, s.time) AS position
				FROM process_samples s, json_each(s.processes) j
				WHERE ${where} AND (j.value ->> '$.key') GLOB ${`${EXECUTABLE_TRACK_PREFIX}*`}
				GROUP BY s.app, s.time, name, detail
			)
			GROUP BY app, hour, name, detail`
	}
	// This runs in the same transaction as the delete. A failed prune retries
	// exactly the same raw rows, and no reading can be counted in both tables.
	const compactProcesses = SqlSchema.void({
		Request: ProcessSample.fields.time,
		execute: Effect.fnUntraced(function* (now) {
			const cutoff = now - hour
			const oldest = Math.floor((now - Duration.toMillis(Duration.days(10))) / hour)
			yield* sql`
				INSERT INTO ${sql(ProcessHour.table)}
				${rawTotals(sql`s.time > ${oldest * hour} AND s.time <= ${cutoff}`)}
				ON CONFLICT (app, hour, name, detail) DO UPDATE SET
					time = MAX(time, excluded.time), readings = readings + excluded.readings,
					cpu = cpu + excluded.cpu, unread = unread + excluded.unread, memory = memory + excluded.memory`
			yield* sql`DELETE FROM process_samples WHERE time <= ${cutoff}`
			yield* sql`DELETE FROM ${sql(ProcessHour.table)} WHERE hour < ${oldest}`
		})
	})
	const listProcessHours = SqlSchema.findAll({
		Request: Schema.Struct({app: ProcessSample.fields.app, now: ProcessSample.fields.time}),
		Result: ProcessTotal,
		execute: query => {
			const after = query.now - Duration.toMillis(Duration.days(10))
			return sql`
				SELECT hour, name, detail, MAX(time) OVER (PARTITION BY hour) AS time, readings, cpu, unread, memory
				FROM (
					SELECT * FROM ${sql(ProcessHour.table)} WHERE app = ${query.app} AND hour >= ${Math.floor(after / hour)}
					UNION ALL
					${rawTotals(sql`s.app = ${query.app} AND s.time > ${after} AND s.time <= ${query.now}`)}
				)`
		}
	})
	// Each series keeps its range, and a bucket goes once all of it has aged out.

	return {
		compactProcesses,
		deleteExpired: SqlSchema.void({
			Request: Sample.fields.time,
			execute: now =>
				Effect.forEach(
					[AppHistory.table, AppStorageHistory.table, MachineSample.table],
					table =>
						sql`DELETE FROM ${sql(table)} WHERE ${sql.or(
							Array.map(
								STEPS,
								step => sql`(step = ${Duration.toMillis(step)} AND since < ${now - Duration.toMillis(retention(step))})`
							)
						)}`,
					{concurrency: 1}
				)
		}),
		listBuckets,
		listProcessHours,
		listProcessSamples,
		listSeries,
		saveProcessSamples,
		saveSamples
	}
}
