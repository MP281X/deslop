import {SqliteClient} from '@effect/sql-sqlite-node'

import {Array, Config, Effect, FileSystem, Layer, Option, Path, Schema, Tuple, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import {appName, packageRoot} from '#server/package.ts'
import {everySoOften} from '#server/rounds.ts'

// A checkout holds `pnpm-workspace.yaml` at its root; an npm installation has none above it.
export const checkoutRoot = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	return yield* Effect.findFirst(
		Array.unfold(packageRoot, directory =>
			Option.liftPredicate(Tuple.make(directory, path.dirname(directory)), step => step[0] !== step[1])
		),
		directory => fs.exists(path.join(directory, 'pnpm-workspace.yaml'))
	)
})

// Where every app of this installation keeps its data, each in the folder of its name.
export const dataRoot = Effect.gen(function* () {
	const root = yield* Option.match(yield* checkoutRoot, {onNone: () => Config.String('HOME'), onSome: Effect.succeed})
	return (yield* Path.Path).join(root, '.deslop')
})

// Where this app keeps its data; naming it creates and changes nothing.
export const dataPath = Effect.gen(function* () {
	return (yield* Path.Path).join(yield* dataRoot, yield* appName)
})

export const dataDirectory = Effect.gen(function* () {
	const directory = yield* dataPath
	yield* (yield* FileSystem.FileSystem).makeDirectory(directory, {mode: 0o700, recursive: true})
	yield* (yield* FileSystem.FileSystem).chmod(directory, 0o700)
	return directory
})

// What the planner knows of the indexes, renewed where SQLite says it is out of date, one index at a time. One known to be large stays known as that: SQLite would walk every index of its table in one go, which held an app up for fourteen seconds and more, to learn that it is still large. Nor is one that nothing is known of walked in a table known to be large: the migration that adds it analyzes it, before anyone waits.
export const renewStatistics = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	// Only makes the table the statistics are in.
	yield* sql`ANALYZE sqlite_schema`
	const due = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({optimize: Schema.String}),
		// The usual checks, but it says what it would run.
		execute: () => sql`PRAGMA optimize(65535)`
	})()
	const small = yield* SqlSchema.findAll({
		Request: Schema.Void,
		Result: Schema.Struct({name: Schema.String, table: Schema.String}),
		execute: () => sql`SELECT name, tbl_name AS "table" FROM sqlite_schema WHERE type = 'index'
			AND NOT EXISTS (SELECT 1 FROM sqlite_stat1 WHERE tbl = tbl_name AND CAST(stat AS INTEGER) >= 100000
				AND (idx = name OR name NOT IN (SELECT idx FROM sqlite_stat1 WHERE idx IS NOT NULL)))`
	})()
	yield* pipe(
		small,
		Array.filter(index => Array.some(due, step => step.optimize === `ANALYZE "main"."${index.table}"`)),
		Effect.forEach(index => Effect.andThen(Effect.yieldNow, sql`ANALYZE ${sql(index.name)}`), {
			concurrency: 1,
			discard: true
		})
	)
})

// WAL commits need no sync of their own to survive a crash of the app. The file keeps its freed pages and fills them again, so what is deleted, such as a key or a ticket, is overwritten there at the next checkpoint, but not in a search index: `FAST` leaves most of it readable. The planner’s statistics stay current every hour.
const tuned = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`PRAGMA synchronous = NORMAL`
		yield* sql`PRAGMA secure_delete = ON`
		// Never while the app starts.
		yield* everySoOften(
			'Store.maintain',
			{every: '1 hour', failed: 'The database’s statistics could not be renewed'},
			Effect.as(renewStatistics, false)
		).pipe(Effect.delay('1 hour'), Effect.forkScoped)
	})
)

// The app's one SQLite database sits in `directory`, the data directory in production and a temporary one in tests; the database and the services share one Reactivity, so a committed write reaches every live query.
export function layerDataStore(directory: string) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const filename = (yield* Path.Path).join(directory, 'data.sqlite')
			// SQLite creates its file but not the folder around it, and gives its -wal and -shm files the database's own mode: it holds keys and personal data, so only the user reads it.
			yield* fs.makeDirectory(directory, {mode: 0o700, recursive: true})
			yield* fs.writeFile(filename, new Uint8Array(), {flag: 'a', mode: 0o600})
			return Layer.provideMerge(tuned, Layer.provideMerge(SqliteClient.layer({filename}), Reactivity.layer))
		})
	)
}

// An app that keeps no data still receives the database services, backed by memory: no file, no migrations and no hourly maintenance.
export const layerMemoryStore = Layer.provideMerge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)
