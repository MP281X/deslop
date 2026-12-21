import {Effect, Stream} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

export function followJournal(spawner: ChildProcessSpawner.ChildProcessSpawner['Service'], args: string[]) {
	return Stream.unwrap(
		ChildProcess.make('journalctl', args, {forceKillAfter: '5 seconds', stderr: 'ignore', stdout: 'pipe'}).pipe(
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
			Effect.map(child => child.stdout.pipe(Stream.decodeText, Stream.splitLines))
		)
	)
}
