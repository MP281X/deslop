import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Option, Stream, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- ingestion refuses every reading this test is about, so it writes them to the store itself.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {AppName} from '@deslop/runtime/shared/activity'

import {MetricQuery} from './contract.ts'
import {MetricReads} from './server.ts'

import {Telemetry} from '#telemetry/server.ts'

const MINUTE = 60_000

const layer = MetricReads.layer.pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer))
)

// Readings nothing can use: a number too large to be one, which SQLite keeps as an infinity, none at all, which it keeps as absent, and lists that hold something else.
const BROKEN = [
	// The one integer SQLite's abs() fails on: a number all the same, and it must not fail the read.
	['buckets', '[-9223372036854775808]'],
	['buckets', '[1e999]'],
	['buckets', '[-1e999]'],
	['buckets', '[1, 1E400]'],
	['buckets', '["5"]'],
	['buckets', '[null]'],
	['buckets', '[[1]]'],
	['buckets', '2'],
	['buckets', '[1,'],
	['bounds', '[1e999]'],
	['value', Infinity - Infinity],
	['value', Infinity],
	['value', -Infinity],
	['count', Infinity],
	['sum', -Infinity],
	['min', -Infinity],
	['max', Infinity]
] as const

it.layer(layer)(test =>
	test.effect(
		'counts a running total from the last reading that is a number: 100, a broken one, then 105',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const reads = yield* MetricReads
			yield* TestClock.setTime(100 * MINUTE)
			yield* sql`INSERT INTO resources (id, service, runtime) VALUES (1, '@deslop/trips-server', 'server')`
			yield* sql`INSERT INTO metrics (id, resource, name, unit, kind, monotonic, temporality, attributes, identified)
				VALUES (1, 1, 'total', '1', 0, 1, 2, '{}', 1)`
			const totals = yield* Effect.forEach(
				BROKEN,
				Effect.fnUntraced(function* (fault) {
					yield* sql`DELETE FROM metric_points`
					yield* sql`INSERT INTO metric_points (metric, time, value, bounds, buckets, identified)
						VALUES (1, ${50 * MINUTE}, 100, '[]', '[]', 1), (1, ${60 * MINUTE}, 102, '[]', '[]', 1),
							(1, ${70 * MINUTE}, 105, '[]', '[]', 1)`
					yield* sql`UPDATE metric_points SET ${sql(fault[0])} = ${fault[1]} WHERE time = ${60 * MINUTE}`
					return yield* pipe(
						reads.metric(MetricQuery.make({app: AppName.make('trips'), name: 'total', range: '1h'})),
						Stream.runHead,
						Effect.map(Option.flatMap(Struct.get('total'))),
						Effect.scoped
					)
				}),
				{concurrency: 1}
			)
			assert.deepStrictEqual(totals, Array.replicate(Option.some(105), BROKEN.length))
		})
	)
)
