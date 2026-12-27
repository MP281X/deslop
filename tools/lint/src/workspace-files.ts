import {Array, Effect, Stream, String, pipe} from 'effect'

import {ChildProcess} from 'effect/process'

// Read NUL-separated paths only after Git has successfully finished writing them.
export const workspaceFiles = Effect.fn('WorkspaceFiles.workspaceFiles')(function* (args: readonly string[]) {
	const git = yield* ChildProcess.make('git', ['ls-files', '-z', ...args], {
		forceKillAfter: '5 seconds',
		stderr: 'inherit'
	})
	const output = yield* Stream.mkString(Stream.decodeText(git.stdout))
	const code = yield* git.exitCode
	if (code !== 0) return yield* Effect.fail(`git ls-files exited with ${code}`)
	return pipe(output, String.split('\0'), Array.filter(String.isNonEmpty))
}, Effect.scoped)
