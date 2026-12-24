import {SqliteClient} from '@effect/sql-sqlite-node'

import {Config, Effect, FileSystem, Layer, Option, Path} from 'effect'
import type {PlatformError} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import {appName, packageRoot} from '#server/package.ts'
import {everySoOften} from '#server/rounds.ts'

// A checkout holds `pnpm-workspace.yaml` at its root; an npm installation has none above it.
export const checkoutRoot = Effect.fn('Store.checkoutRoot')(function* (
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

// WAL commits need no sync of their own to survive a crash of the app. The file keeps its freed pages and fills them again, so what is deleted, such as a key or a ticket, is overwritten there at the next checkpoint, but not in a search index: `FAST` leaves most of it readable. The planner's statistics stay current every hour.
const tuned = Layer.effectDiscard(
	Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`PRAGMA synchronous = NORMAL`
		yield* sql`PRAGMA secure_delete = ON`
		// Never while the app starts.
		yield* everySoOften(
			'Store.maintain',
			{every: '1 hour', failed: 'The database’s statistics could not be renewed'},
			Effect.as(sql`PRAGMA optimize`, false)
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
