import {Array, Effect, FileSystem, Option, Record, String, Struct, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

// Each numbered entry's name and text, from its key to the next key at the same depth or the record's end.
function entriesOf(source: string) {
	return pipe(
		String.matchAll(
			source,
			/^(?<indent>\t+)'(?<name>\d{4}_\w+)':(?<body>[\s\S]*?)(?=^\k<indent>'\d{4}_|^(?!\k<indent>)\t*\S)/gmu
		),
		Array.fromIterable,
		Array.map(entry => ({
			body: pipe(entry.groups?.['body'] ?? '', String.replaceAll(/\s+/gu, ' '), String.trim, String.replace(/,$/u, '')),
			name: entry.groups?.['name'] ?? ''
		}))
	)
}

// A database that ran a migration never runs it again, so a released entry keeps its text. A later baseline may replace the whole entry.
export function migrationFindings(file: string, released: string, current: string) {
	const entries = Array.groupBy(entriesOf(current), Struct.get('name'))
	return pipe(
		entriesOf(released),
		Array.filter(before =>
			pipe(
				entries,
				Record.get(before.name),
				Option.exists(same => !Array.some(same, entry => entry.body === before.body))
			)
		),
		Array.map(Struct.get('name')),
		Array.map(
			name =>
				`${file}: '${name}' is on main, so production already ran it; restore it and make the change in a new numbered migration.`
		)
	)
}

// Without main's history, as in a shallow checkout of another branch, nothing is compared.
export const checkMigrations = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
	const findings = yield* pipe(
		yield* spawner.string(
			ChildProcess.make('git', ['ls-files', '-z', '--', '*migrations.ts'], {forceKillAfter: '5 seconds'})
		),
		String.split('\0'),
		Array.filter(String.isNonEmpty),
		Effect.filter(fs.exists),
		Effect.flatMap(
			Effect.forEach(
				Effect.fnUntraced(function* (file) {
					const released = yield* spawner.string(
						ChildProcess.make('git', ['show', `origin/main:${file}`], {forceKillAfter: '5 seconds', stderr: 'ignore'})
					)
					return migrationFindings(file, released, yield* fs.readFileString(file))
				}),
				{concurrency: 1}
			)
		),
		Effect.map(Array.flatten)
	)
	if (Array.isArrayNonEmpty(findings)) return yield* Effect.fail(Array.join(findings, '\n'))
})
