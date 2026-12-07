import {Array, Boolean, DateTime, Effect, Option, Stream, String, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import type {UnitId} from './contract.ts'
import type {Command} from './sources.ts'

import {DeployError} from '#machine/contract.ts'

const LOG_LINES = 200

export function followJournal(spawner: ChildProcessSpawner.ChildProcessSpawner['Service'], args: string[]) {
	return Stream.unwrap(
		pipe(
			ChildProcess.make('journalctl', args, {stderr: 'ignore', stdout: 'pipe'}),
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
			Effect.map(child => pipe(child.stdout, Stream.decodeText, Stream.splitLines))
		)
	)
}

export const followLogs = Effect.fnUntraced(function* (
	command: Command,
	spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
	unit: UnitId
) {
	const since = DateTime.toEpochMillis(yield* DateTime.now) / 1000
	const args = ['--quiet', '--no-pager', '--output=short-iso', `--user-unit=${unit}`]
	const initial = yield* command('journalctl', [...args, `--lines=${LOG_LINES}`, '--show-cursor'])
	const cursor = String.match(initial, /(?:^|\n)-- cursor: (?<cursor>[^\n]+)\n?$/u)
	const entries = String.trimEnd(
		Option.match(cursor, {onNone: () => initial, onSome: match => String.slice(initial, 0, match.index)})
	)
	return pipe(
		followJournal(spawner, [
			...args,
			'--follow',
			'--no-tail',
			Option.match(cursor, {
				onNone: () => `--since=@${since}`,
				onSome: match => `--after-cursor=${match.groups?.['cursor']}`
			})
		]),
		Stream.mapError(cause => DeployError.make({cause, message: 'Could not follow the journal for this unit.'})),
		Stream.concat(Stream.fail(DeployError.make({message: 'The journal stopped following this unit.'}))),
		Stream.scan(
			() =>
				Boolean.match(entries === '', {
					onFalse: () => pipe(entries, String.split('\n'), Array.takeRight(LOG_LINES)),
					onTrue: Array.empty<string>
				}),
			(lines, entry) => pipe(lines, Array.append(entry), Array.takeRight(LOG_LINES))
		),
		// Keep the full stream value within the RPC frame even with unusually long entries.
		Stream.map(lines => pipe(lines, Array.join('\n'), String.slice(-200_000))),
		Stream.rechunk(1)
	)
})
