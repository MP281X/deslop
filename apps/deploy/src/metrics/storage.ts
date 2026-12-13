import {Number, Array, Duration, Effect, Option, Record, Schema, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {AppHistory, HistoryMinutes, MachineSample, ProcessSample, Sample} from './contract.ts'
import {SERIES} from './history.ts'

// The history's tables, as the sampler writes them and the charts read them.
export function makeStore(sql: SqlClient.SqlClient) {
	// Legacy app rows have no CPU coverage; never infer it from the machine. A measured empty app list is distinct from an unread one.
	const joinedSamples = sql`SELECT s.*,
		CASE WHEN COUNT(a.app) = 0 THEN CASE WHEN s.appsCoverage > 0 THEN '[]' END ELSE
			json_group_array(json_patch('{}', json_object('id', a.app, 'cpu', a.cpu, 'cpuCoverage', a.cpuCoverage, 'memory', a.memory)))
		END AS apps
		FROM ${sql(MachineSample.table)} s
		LEFT JOIN ${sql(AppHistory.table)} a ON a.step = s.step AND a.since = s.since`
	// The stored point of each series that a measurement at this time joins.
	const listBuckets = SqlSchema.findAll({
		Request: Sample.fields.time,
		Result: Sample,
		execute: time =>
			sql`${joinedSamples} WHERE ${sql.or(
				Array.map(Record.values(SERIES), spacing => {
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
			sql`DELETE FROM ${sql(AppHistory.table)} WHERE ${sql.or(
				Array.map(rows, row => sql`(step = ${row.step} AND since = ${row.since})`)
			)}`
	})
	const saveAppSamples = SqlSchema.void({
		Request: Schema.NonEmptyArray(AppHistory.insert),
		execute: rows => sql`INSERT INTO ${sql(AppHistory.table)} ${sql.insert(rows)}`
	})
	// Statements of at most 500 rows, well inside SQLite's bound on variables however many apps a backlog holds.
	const saveSamples = Effect.fnUntraced(function* (rows: Array.NonEmptyReadonlyArray<Sample>) {
		const machines = pipe(
			rows,
			Array.map(row => Struct.omit(row, ['apps'])),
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
	const deleteProcessSamples = SqlSchema.void({
		Request: ProcessSample.fields.time,
		execute: before => sql`DELETE FROM ${sql(ProcessSample.table)} WHERE time <= ${before}`
	})
	// Each series keeps its range, and a bucket goes once all of it has aged out.

	return {
		deleteExpired: SqlSchema.void({
			Request: Sample.fields.time,
			execute: now =>
				Effect.forEach(
					[AppHistory.table, MachineSample.table],
					table =>
						sql`DELETE FROM ${sql(table)} WHERE ${sql.or(
							Array.map(
								HistoryMinutes.literals,
								minutes =>
									sql`(step = ${Duration.toMillis(SERIES[minutes])} AND since < ${now - Duration.toMillis(Duration.minutes(minutes)) - Duration.toMillis(SERIES[minutes])})`
							)
						)}`,
					{concurrency: 1}
				)
		}),
		deleteProcessSamples,
		listBuckets,
		listProcessSamples,
		listSeries,
		saveProcessSamples,
		saveSamples
	}
}
