import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, Layer, Schema} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- the page count is the database's own, which no service answer shows.
import {SqlClient, SqlSchema} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {layerDataStore} from './store.ts'

it.layer(
	Layer.provide(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		),
		NodeServices.layer
	)
)(test =>
	test.effect(
		'returns every freed page to the disk in steps of 1024',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const freePages = SqlSchema.findOne({
				Request: Schema.Void,
				Result: Schema.Struct({freelist_count: Schema.Int}),
				execute: () => sql`PRAGMA freelist_count`
			})
			yield* sql`CREATE TABLE blobs (value BLOB NOT NULL) STRICT`
			yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO blobs SELECT zeroblob(4000) FROM n`
			yield* sql`DELETE FROM blobs`
			assert.isAbove((yield* freePages()).freelist_count, 2048)
			yield* TestClock.adjust('1 hour')
			yield* TestClock.adjust('1 second')
			assert.strictEqual((yield* freePages()).freelist_count, 0)
		})
	)
)
