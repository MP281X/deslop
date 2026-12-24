import {SqliteClient} from '@effect/sql-sqlite-node'

import {Config, Effect, FileSystem, Layer, Option, Path, Schedule, Schema} from 'effect'
import type {PlatformError} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {appName, packageRoot} from '#server/package.ts'
import {everySoOften} from '#server/rounds.ts'

// A checkout holds `pnpm-workspace.yaml` at its root; an npm installation has none above it.
const checkoutRoot = Effect.fnUntraced(function* (
	directory: string
): Effect.fn.Return<Option.Option<string>, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> {
	const path = yield* Path.Path
	if (yield* (yield* FileSystem.FileSystem).exists(path.join(directory, 'pnpm-workspace.yaml'))) {
		return Option.some(directory)
	}
	if (path.dirname(directory) === directory) return Option.none()
	return yield* checkoutRoot(path.dirname(directory))
})

// Where this app keeps its data; naming it creates and changes nothing.
export const dataPath = Effect.gen(function* () {
	const path = yield* Path.Path
	const name = yield* appName
	const root = yield* checkoutRoot(packageRoot)
	if (Option.isNone(root)) return yield* Effect.map(Config.String('HOME'), home => path.join(home, '.deslop', name))
	return yield* Effect.succeed(path.join(root.value, '.deslop', name))
})

export const dataDirectory = Effect.gen(function* () {
	const directory = yield* dataPath
	yield* (yield* FileSystem.FileSystem).makeDirectory(directory, {mode: 0o700, recursive: true})
	yield* (yield* FileSystem.FileSystem).chmod(directory, 0o700)
	return directory
})

// Every app's database once held its own sign-ins; Gateway's cookie replaced them.
const retiredSessions = Layer.effectDiscard(
	Migrator.make({})({
		loader: Migrator.fromRecord({
			'0002_drop_sessions': Effect.flatMap(SqlClient.SqlClient, sql => sql`DROP TABLE IF EXISTS sessions`)
		}),
		table: 'sessions_migrations'
	})
)

// WAL commits need no sync of their own to survive a crash of the app; freed pages return to the disk and the planner's statistics stay current every hour.
const tuned = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`PRAGMA synchronous = NORMAL`
		const freePages = SqlSchema.findOneOption({
			Request: Schema.Void,
			Result: Schema.Struct({freelist_count: Schema.Int}),
			execute: () => sql`PRAGMA freelist_count`
		})()
		// node:sqlite blocks the event loop per statement: in a database of 4 GB, 1024 pages took about 0.1 s and up to 0.9 s, 128 pages take about 15 ms.
		const maintain = sql`PRAGMA incremental_vacuum(128)`.pipe(
			Effect.andThen(freePages),
			Effect.repeat({schedule: Schedule.spaced('50 millis'), while: Option.exists(row => row.freelist_count > 0)}),
			Effect.andThen(sql`PRAGMA optimize`),
			Effect.as(false)
		)
		// Never while the app starts.
		yield* everySoOften(
			'Store.maintain',
			{every: '1 hour', failed: 'The database could not be compacted'},
			maintain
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
			// Incremental vacuum is fixed when SQLite writes the first page, and the WAL switch writes it, so a new database takes both on a connection that has not enabled WAL.
			if ((yield* fs.stat(filename)).size === 0n) {
				yield* Effect.gen(function* () {
					const sql = yield* SqliteClient.make({disableWAL: true, filename})
					yield* sql`PRAGMA auto_vacuum = INCREMENTAL`
					yield* sql`PRAGMA journal_mode = WAL`

					if (
						!Option.exists(
							yield* SqlSchema.findOneOption({
								Request: Schema.Void,
								Result: Schema.Struct({auto_vacuum: Schema.Int}),
								execute: () => sql`PRAGMA auto_vacuum`
							})(),
							row => row.auto_vacuum === 2
						)
					) {
						return yield* Effect.die(`${filename} was created without incremental vacuum`)
					}
				}).pipe(Effect.scoped, Effect.provideServiceEffect(Reactivity.Reactivity, Reactivity.make))
			}
			return Layer.provideMerge(
				retiredSessions,
				Layer.provideMerge(tuned, Layer.provideMerge(SqliteClient.layer({filename}), Reactivity.layer))
			)
		})
	)
}

// An app that keeps no data still receives the database services, backed by memory: no file, no migrations and no hourly maintenance.
export const layerMemoryStore = Layer.provideMerge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)
