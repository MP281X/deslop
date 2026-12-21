import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Schema} from 'effect'

import {TestClock} from 'effect/testing'

import {sweepDeletions} from './deletions.ts'
import {layerMemoryStore} from './store.ts'

export type RowId = typeof RowId.Type
export const RowId = Schema.NonEmptyString.pipe(Schema.brand('RowId'))

it.layer(layerMemoryStore)(test =>
	test.effect(
		'finishes what an earlier run left due, and one row that cannot go never holds up the others',
		Effect.fnUntraced(function* () {
			const sql = yield* SqliteClient.SqliteClient
			const swept = yield* Deferred.make<void>()
			yield* sql`CREATE TABLE things (id TEXT PRIMARY KEY, deleteAt INTEGER) STRICT`
			yield* sql`INSERT INTO things VALUES ('kept', NULL), ('', -3), ('stuck', -2), ('overdue', -1), ('soon', 5000), ('later', 90000)`
			yield* sweepDeletions('things', {
				id: RowId,
				keys: ['things'],
				purge: Effect.fnUntraced(function* (id) {
					if (id === 'stuck') return yield* Effect.fail('stuck')
					yield* sql`DELETE FROM things WHERE id = ${id}`
					if (id === 'soon') yield* Deferred.succeed(swept, undefined)
				})
			})
			yield* TestClock.adjust('5 seconds')
			yield* Deferred.await(swept)
			assert.deepStrictEqual(yield* sql`SELECT id FROM things ORDER BY id`.values, [
				[''],
				['kept'],
				['later'],
				['stuck']
			])
		})
	)
)
