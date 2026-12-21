import {Number, Array, Duration, Effect, Option, Schema, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {AppHistory, AppStorageHistory, MachineSample, ProcessMinute, Sample} from './contract.ts'
import {STEPS, retention} from './history.ts'

// One unreadable minute leaves a gap, not an unreadable hour.
const readableMinutes = Array.filterMap((row: unknown) => Schema.decodeUnknownResult(ProcessMinute)(row))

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
	const listProcessRows = SqlSchema.findAll({
		Request: Schema.Struct({app: ProcessMinute.fields.app, from: ProcessMinute.fields.minute}),
		Result: Schema.Unknown,
		execute: query =>
			sql`SELECT * FROM ${sql(ProcessMinute.table)} WHERE app = ${query.app} AND minute >= ${query.from}`
	})
	const saveProcessMinutes = SqlSchema.void({
		Request: Schema.NonEmptyArray(ProcessMinute.insert),
		execute: rows => sql`INSERT OR REPLACE INTO ${sql(ProcessMinute.table)} ${sql.insert(rows)}`
	})
	const listAppsMinute = SqlSchema.findAll({
		Request: Schema.Struct({apps: Schema.NonEmptyArray(ProcessMinute.fields.app), minute: ProcessMinute.fields.minute}),
		Result: Schema.Unknown,
		execute: query =>
			sql`SELECT * FROM ${sql(ProcessMinute.table)} WHERE minute = ${query.minute} AND ${sql.in('app', query.apps)}`
	})
	const deleteExpiredProcesses = SqlSchema.void({
		Request: ProcessMinute.fields.minute,
		execute: from => sql`DELETE FROM ${sql(ProcessMinute.table)} WHERE minute < ${from}`
	})
	// Each series keeps its range, and a bucket goes once all of it has aged out.
	return {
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
		deleteExpiredProcesses,
		listAppsMinute: (query: {readonly apps: readonly ProcessMinute['app'][]; readonly minute: number}) =>
			pipe(
				query.apps,
				Array.chunksOf(500),
				Effect.forEach(apps => listAppsMinute({apps, minute: query.minute}), {concurrency: 1}),
				Effect.map(chunks => readableMinutes(Array.flatten(chunks)))
			),
		listBuckets,
		listProcessMinutes: (query: Parameters<typeof listProcessRows>[0]) =>
			Effect.map(listProcessRows(query), readableMinutes),
		listSeries,
		saveProcessMinutes: (rows: readonly ProcessMinute[]) =>
			pipe(rows, Array.chunksOf(500), Effect.forEach(saveProcessMinutes, {concurrency: 1})),
		saveSamples
	}
}
