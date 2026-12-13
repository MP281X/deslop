import {Number, Array, DateTime, Effect, Function, Option, Stream, String, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {LOG_CHARS, LOG_LINES, LogFrame} from './contract.ts'
import type {UnitId} from './contract.ts'
import type {Command} from './sources.ts'

import {DeployError} from '#machine/contract.ts'

function bounded(text: string) {
	if (String.isEmpty(text)) return []
	return pipe(text, String.slice(-LOG_CHARS), String.split('\n'), Array.takeRight(LOG_LINES))
}

export function followJournal(spawner: ChildProcessSpawner.ChildProcessSpawner['Service'], args: string[]) {
	return Stream.unwrap(
		ChildProcess.make('journalctl', args, {forceKillAfter: '5 seconds', stderr: 'ignore', stdout: 'pipe'}).pipe(
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
			Effect.map(child => child.stdout.pipe(Stream.decodeText, Stream.splitLines))
		)
	)
}

export const followLogs = Effect.fn('Journal.followLogs')(function* (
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
	return followJournal(spawner, [
		...args,
		'--follow',
		'--no-tail',
		Option.match(cursor, {
			onNone: () => `--since=@${since}`,
			onSome: match => `--after-cursor=${match.groups?.['cursor']}`
		})
	]).pipe(
		Stream.mapError(cause =>
			DeployError.make({cause: Option.some(cause), message: 'Could not follow the journal for this unit.'})
		),
		Stream.groupedWithin(64, '150 millis'),
		Stream.mapAccum(Function.constant(1), (revision, lines) => [
			Number.increment(revision),
			[LogFrame.make({lines: bounded(Array.join(lines, '\n')), revision})]
		]),
		Stream.prepend([LogFrame.make({lines: bounded(entries), revision: 0})]),
		Stream.concat(Stream.fail(DeployError.make({message: 'The journal stopped following this unit.'})))
	)
})
