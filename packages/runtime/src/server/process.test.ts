import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Option, Schema, String} from 'effect'

import {TestClock} from 'effect/testing'

import {AppError, excerpt, executeProcess, verbOf} from './process.ts'

it('quotes a long diagnostic by its start and end only', () => {
	const quoted = excerpt(`npm ERR! start${String.repeat('x', 10_000)}last line`, 100)
	assert.isTrue(String.startsWith(quoted, 'npm ERR! start'))
	assert.isTrue(String.endsWith(quoted, 'last line'))
	assert.isBelow(quoted.length, 150)
	assert.strictEqual(excerpt('short', 100), 'short')
})

it('names what a command was asked to do, never a path, an address, a number or what follows', () => {
	assert.deepStrictEqual(verbOf(['--user', 'show', '--all', '--', 'trips.service']), Option.some('show'))
	assert.deepStrictEqual(verbOf(['whois', '--json', '100.64.0.7']), Option.some('whois'))
	assert.isTrue(Option.isNone(verbOf(['--config', '/srv/Caddyfile', 'reload'])))
	assert.isTrue(Option.isNone(verbOf(['100.64.0.7', 'up'])))
	assert.isTrue(Option.isNone(verbOf(['-n', '19', 'du'])))
	assert.isTrue(Option.isNone(verbOf(['-H'])))
})

it.layer(NodeServices.layer)(test =>
	test.effect(
		'names the command and subcommand that ran out of time, never its folder or other arguments',
		Effect.fnUntraced(function* () {
			const run = yield* Effect.forkChild(
				Effect.flip(executeProcess('/bin/sh', ['-c', 'sleep 30', 'secret-spec'], {timeout: '5 seconds'}))
			)
			yield* Effect.yieldNow
			yield* TestClock.adjust('5 seconds')
			const failure = yield* Fiber.join(run)
			assert.isTrue(Schema.is(AppError)(failure))
			if (!Schema.is(AppError)(failure)) return
			// The command that ran is named, and nothing it was given past its subcommand.
			assert.isTrue(String.startsWith(failure.message, 'sh -c '))
			assert.isFalse(String.includes(failure.message, 'secret-spec'))
		})
	)
)

function ended(code: number) {
	return executeProcess('/bin/sh', ['-c', `echo kept; echo gone >&2; exit ${code}`], {
		answer: found => Option.liftPredicate(found.stdout, () => found.code === 3 && found.stderr === 'gone\n')
	})
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'answers for an exit its caller reads as an answer, and fails for any other',
		Effect.fnUntraced(function* () {
			assert.strictEqual(yield* ended(3), 'kept\n')
			assert.isTrue(Schema.is(AppError)(yield* Effect.flip(ended(4))))
		})
	)
)
