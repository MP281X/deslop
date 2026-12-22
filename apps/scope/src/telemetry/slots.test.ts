import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Layer, MutableList, Option, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the journal is the store's own triggers, so its test writes the rows they watch.
import {SqlClient} from 'effect/sql'

import {slotJournal} from './slots.ts'

const MINUTE = 60_000
const layer = Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)

it.layer(layer)(test =>
	test.effect(
		'reads a slot again only once a write lands in it, and lets it go when the range moves past it',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* sql`CREATE TABLE traces (id INTEGER PRIMARY KEY, start REAL, duration REAL, name TEXT, resource INTEGER, broken BLOB, waits INTEGER, rooted INTEGER)`
			const reads = MutableList.make<number>()
			const slots = yield* (yield* slotJournal(sql, 'traces'))(MINUTE, bounds => {
				MutableList.append(reads, bounds.at)
				return Effect.succeed(bounds)
			})
			const readsOf = Effect.fnUntraced(function* (first: number, last: number) {
				yield* slots(first, last)
				return MutableList.takeAll(reads)
			})
			const found = yield* slots(1, 3)
			assert.deepStrictEqual(
				Array.map(found, slot => [
					DateTime.toEpochMillis(slot.from),
					Option.getOrUndefined(Option.map(slot.until, DateTime.toEpochMillis))
				]),
				[
					[MINUTE, 2 * MINUTE],
					[2 * MINUTE, 3 * MINUTE],
					// The newest slot has no end, so what a fast clock dates past now is in it.
					[3 * MINUTE, undefined]
				]
			)
			MutableList.clear(reads)
			// The newest slot is read each time: it is still being written to.
			assert.deepStrictEqual(yield* readsOf(1, 3), [3])
			yield* sql`INSERT INTO traces (id, start) VALUES (1, ${2 * MINUTE + 500})`
			assert.deepStrictEqual(yield* readsOf(1, 3), [2, 3])
			// A root that arrives later can move its trace: both slots are read again.
			yield* sql`UPDATE traces SET start = ${MINUTE + 500} WHERE id = 1`
			assert.deepStrictEqual(yield* readsOf(1, 3), [1, 2, 3])
			const undone = yield* Effect.flip(
				sql.withTransaction(Effect.andThen(sql`DELETE FROM traces`, Effect.fail('undone' as const)))
			)
			assert.strictEqual(undone, 'undone')
			assert.deepStrictEqual(yield* readsOf(1, 3), [3])
			// The slot that was newest ends once the range moves on, and the one left behind is forgotten.
			assert.deepStrictEqual(yield* readsOf(2, 4), [3, 4])
			assert.deepStrictEqual(yield* readsOf(1, 4), [1, 4])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'reads the slot after a late point again too, since a running total counts from it',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* sql`CREATE TABLE metrics (id INTEGER PRIMARY KEY, unit TEXT)`
			yield* sql`CREATE TABLE metric_points (id INTEGER PRIMARY KEY, metric INTEGER, time REAL, value REAL DEFAULT 1, count REAL, sum REAL, min REAL, max REAL, bounds TEXT DEFAULT '[]', buckets TEXT DEFAULT '[]')`
			const reads = MutableList.make<number>()
			const readsNow = pipe(
				yield* (yield* slotJournal(sql, 'metrics'))(MINUTE, bounds => {
					MutableList.append(reads, bounds.at)
					return Effect.void
				}),
				slots => slots(1, 9),
				Effect.map(() => MutableList.takeAll(reads))
			)
			yield* sql`INSERT INTO metrics VALUES (1, 'ms'), (2, 'ms')`
			yield* sql`INSERT INTO metric_points (metric, time) VALUES (1, ${MINUTE}), (1, ${5 * MINUTE}), (2, ${4 * MINUTE})`
			assert.lengthOf(yield* readsNow, 9)
			yield* sql`INSERT INTO metric_points (metric, time) VALUES (1, ${3 * MINUTE})`
			assert.deepStrictEqual(yield* readsNow, [3, 5, 9])
			// A corrected definition reaches every slot of its series, and no other's.
			yield* sql`UPDATE metrics SET unit = 's' WHERE id = 1`
			assert.deepStrictEqual(yield* readsNow, [1, 3, 5, 9])
			// So does a point let go to the one after it.
			yield* sql`DELETE FROM metric_points WHERE metric = 1 AND time = ${3 * MINUTE}`
			assert.deepStrictEqual(yield* readsNow, [3, 5, 9])
			// A point nothing can read is no point to count from: the one after it changes.
			yield* sql`UPDATE metric_points SET buckets = '["bad"]' WHERE metric = 1 AND time = ${5 * MINUTE}`
			yield* sql`INSERT INTO metric_points (metric, time) VALUES (1, ${8 * MINUTE})`
			assert.deepStrictEqual(yield* readsNow, [5, 8, 9])
			yield* sql`DELETE FROM metric_points WHERE metric = 1 AND time = ${MINUTE}`
			assert.deepStrictEqual(yield* readsNow, [1, 8, 9])
			// An identified export replaces a point whose minute is still marked.
			yield* sql`CREATE UNIQUE INDEX series ON metric_points (metric, time)`
			yield* Effect.repeat(
				sql`INSERT INTO metric_points (metric, time, value) VALUES (1, ${7 * MINUTE}, 2)
					ON CONFLICT (metric, time) DO UPDATE SET value = excluded.value`,
				{times: 2}
			)
			assert.deepStrictEqual(yield* readsNow, [7, 8, 9])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'counts a trace once when its late root moves it to another slot while the range is read',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			yield* sql`CREATE TABLE traces (id INTEGER PRIMARY KEY, start REAL, duration REAL, name TEXT, resource INTEGER, broken BLOB, waits INTEGER, rooted INTEGER)`
			yield* sql`INSERT INTO traces (id, start) VALUES (1, ${MINUTE})`
			// Its root lands right after the slot it was in is read.
			const slots = yield* (yield* slotJournal(sql, 'traces'))(
				MINUTE,
				Effect.fnUntraced(function* (bounds) {
					const from = DateTime.toEpochMillis(bounds.from)
					const found = yield* sql`SELECT id FROM traces WHERE start >= ${from} AND start < ${from + MINUTE}`
					yield* sql`UPDATE traces SET start = ${3 * MINUTE} WHERE start = ${MINUTE}`
					return found
				})
			)
			assert.deepStrictEqual(Array.map(yield* slots(1, 4), Array.length), [0, 0, 1, 0])
		})
	)
)
