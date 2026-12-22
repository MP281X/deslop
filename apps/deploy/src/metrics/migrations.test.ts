import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {DateTime, Effect, FileSystem, Layer, Option, Record, Schema, String} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- a migration's test reads the rows it rewrote.
import {Migrator, SqlClient} from 'effect/sql'

import {layerDataStore} from '@deslop/runtime/server/store'

import {ProcessMinute, ProcessPeak} from './contract.ts'
import {migrations} from './migrations.ts'

import {AppId, ProcessLabel} from '#inventory/contract.ts'

const APP = AppId.make('service:user:deslop-web.service')

const store = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
		})
	),
	NodeServices.layer
)

function migrate(upTo: string) {
	return Migrator.make({})({
		loader: Migrator.fromRecord(Record.filter(migrations, (_, key) => String.localeCompare(key, upTo) < 0)),
		table: 'metrics_migrations'
	})
}

function peak(key: string, cpu: Option.Option<number>, memory: number, time: number) {
	return ProcessPeak.make({
		cpu,
		key,
		label: ProcessLabel.make({detail: '', name: 'node'}),
		memory,
		time: DateTime.makeUnsafe(time)
	})
}

it.layer(store)(test => {
	test.effect(
		'folds readings into each minute’s peaks, leaving behind keys from command arguments and what cannot be read',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* migrate('0008')
			const label = '"label":{"detail":"","name":"node"}'
			yield* sql`INSERT INTO process_samples (app, time, processes) VALUES
				(${APP}, 1000, ${`[{"cpu":85,"key":"executable:a",${label},"memory":4}]`}),
				(${APP}, 2000, '{'),
				(${APP}, 3000, '["text",7,null]'),
				(${APP}, 60000, ${`[{"cpu":1,"key":"executable:a",${label},"memory":9},{"key":"legacy:argv:PRIVATE",${label},"memory":1}]`}),
				(${APP}, 61000, ${`[{"key":"executable:b",${label}},{"key":"executable:c",${label},"memory":3},{"key":"executable:d",${label},"memory":1e999},{"cpu":-9223372036854775808,"key":"executable:e",${label},"memory":1},{"key":"executable:f",${label},"memory":9223372036854775807}]`})`
			yield* migrate('0009')
			assert.deepStrictEqual(
				yield* Effect.flatMap(
					sql`SELECT * FROM process_minutes ORDER BY minute`,
					Schema.decodeUnknownEffect(Schema.Array(ProcessMinute))
				),
				[
					ProcessMinute.make({app: APP, minute: 0, processes: [peak('executable:a', Option.some(85), 9, 60_000)]}),
					ProcessMinute.make({app: APP, minute: 1, processes: [peak('executable:c', Option.none(), 3, 61_000)]})
				]
			)
		})
	)
})
