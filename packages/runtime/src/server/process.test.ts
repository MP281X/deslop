import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Option, Schema, String} from 'effect'

import {TestClock} from 'effect/testing'

import {AppError, excerpt, executeProcess} from './process.ts'

it('quotes a long diagnostic by its start and end only', () => {
	const quoted = excerpt(`npm ERR! start${String.repeat('x', 10_000)}last line`, 100)
	assert.isTrue(String.startsWith(quoted, 'npm ERR! start'))
	assert.isTrue(String.endsWith(quoted, 'last line'))
	assert.isBelow(quoted.length, 150)
	assert.strictEqual(excerpt('short', 100), 'short')
})

it.layer(NodeServices.layer)(test =>
	test.effect(
		'names the command and subcommand that ran out of time, never its other arguments',
		Effect.fnUntraced(function* () {
			const run = yield* Effect.forkChild(
				Effect.flip(executeProcess('sh', ['-c', 'sleep 30', 'secret-spec'], {timeout: '5 seconds'}))
			)
			yield* Effect.yieldNow
			yield* TestClock.adjust('5 seconds')
			const failure = yield* Fiber.join(run)
			assert.isTrue(Schema.is(AppError)(failure))
			if (!Schema.is(AppError)(failure)) return
			// A timeout, not an exit: the command that ran is named, and nothing it was given past its subcommand.
			assert.isTrue(Option.isNone(failure.exitCode))
			assert.isTrue(String.startsWith(failure.message, 'sh -c '))
			assert.isFalse(String.includes(failure.message, 'secret-spec'))
		})
	)
)
