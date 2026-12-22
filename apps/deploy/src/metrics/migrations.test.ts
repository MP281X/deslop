import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, FileSystem, Layer, Record, Schema, String, Struct, pipe} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- a migration's test reads the rows it rewrote.
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {layerDataStore} from '@deslop/runtime/server/store'

import {migrations} from './migrations.ts'

import {AppId} from '#inventory/contract.ts'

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

it.layer(store)(test => {
	test.effect(
		'drops what was kept of single processes, whatever state it is in, and nothing else',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* migrate('0008')
			yield* sql`INSERT INTO process_samples (app, time, processes) VALUES
				(${APP}, 1000, ${'[{"cpu":85,"key":"executable:a","label":{"detail":"","name":"node"},"memory":4}]'}),
				(${APP}, 2000, '{')`
			const names = SqlSchema.findAll({
				Request: Schema.Void,
				Result: Schema.Struct({name: Schema.String}),
				execute: () => sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`
			})(undefined)
			const before = yield* names
			yield* migrate('0010')
			assert.deepStrictEqual(
				Array.map(yield* names, Struct.get('name')),
				pipe(
					before,
					Array.map(Struct.get('name')),
					Array.filter(name => !String.startsWith(name, 'process_'))
				)
			)
		})
	)
})
