import {Number, Array, Duration, Effect, Option, Schema, Struct, pipe} from 'effect'

import {SqlSchema} from 'effect/sql'
import type {SqlClient} from 'effect/sql'

import {AppHistory, MachineSample, Sample} from './contract.ts'
import {STEPS, retention} from './history.ts'

// The history's tables, as the sampler writes them and the charts read them.
export function makeStore(sql: SqlClient.SqlClient) {
	// Each point with its apps, or with those named alone.
	function joined(apps: Option.Option<readonly string[]>) {
		return sql`SELECT s.*,
		CASE WHEN COUNT(a.app) > 0 THEN
			json_group_array(json_patch('{}', json_object('id', a.app, 'cpu', a.cpu, 'memory', a.memory)))
		END AS apps
		FROM ${sql(MachineSample.table)} s
		LEFT JOIN ${sql(AppHistory.table)} a ON a.step = s.step AND a.since = s.since
		${Option.match(apps, {onNone: () => sql``, onSome: names => sql`AND ${sql.in('a.app', names)}`})}`
	}
	// The stored point of each series that a measurement at this time joins.
	const listBuckets = SqlSchema.findAll({
		Request: Sample.fields.time,
		Result: Sample,
		execute: time =>
			sql`${joined(Option.none())} WHERE ${sql.or(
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
					Array.map(app => ({app: app.id, cpu: app.cpu, memory: app.memory, since: row.since, step: row.step}))
				)
			),
			Array.chunksOf(500),
			Effect.forEach(saveAppSamples, {concurrency: 1})
		)
	})
	// One series from a bucket before the range's start: a point covers at most its step, so none that ends inside the range is missed.
	const listSeries = SqlSchema.findAll({
		Request: Schema.Struct({
			after: Sample.fields.since,
			apps: Schema.Option(Schema.Array(Schema.String)),
			step: Sample.fields.step
		}),
		Result: Sample,
		execute: query =>
			sql`${joined(query.apps)} WHERE s.step = ${query.step} AND s.since > ${query.after} GROUP BY s.step, s.since ORDER BY s.since`
	})
	// How full the disks were, without the apps beside it.
	const listStorage = SqlSchema.findAll({
		Request: Schema.Struct({after: Sample.fields.time, step: Sample.fields.step}),
		Result: Schema.Struct(Struct.pick(MachineSample.fields, ['storageUsed', 'time'])),
		execute: query =>
			sql`SELECT storageUsed, time FROM ${sql(MachineSample.table)} WHERE step = ${query.step} AND time >= ${query.after} ORDER BY since`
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
								STEPS,
								step => sql`(step = ${Duration.toMillis(step)} AND since < ${now - Duration.toMillis(retention(step))})`
							)
						)}`,
					{concurrency: 1}
				)
		}),
		listBuckets,
		listSeries,
		listStorage,
		saveSamples
	}
}
