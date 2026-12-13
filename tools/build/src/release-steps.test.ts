import {assert, it} from '@effect/vitest'

import {
	Array,
	Data,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	Function,
	Layer,
	Option,
	Path,
	Predicate,
	Ref,
	Schema,
	Sink,
	Stream,
	String
} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {
	RegistryMetadata,
	RegistryState,
	ReleaseError,
	publishTarball,
	readRegistry,
	missingPackage,
	registryState,
	staleRuns
} from './release-steps.ts'

const TLOG: Reply = {code: 1, stderr: 'npm error code TLOG_CREATE_ENTRY_ERROR', stdout: ''}
const NOT_FOUND: Reply = {code: 1, stderr: 'npm error code E404', stdout: ''}

type Reply = {readonly code: number; readonly stderr: string; readonly stdout: string}

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

// npm answers from a script in order; each call is logged by its command line.
const scripted = Effect.fnUntraced(function* (replies: readonly Reply[]) {
	const calls = yield* Ref.make(Array.empty<string>())
	const remaining = yield* Ref.make(replies)
	return {
		calls,
		spawner: ChildProcessSpawner.make(
			Effect.fnUntraced(function* (command) {
				if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
				yield* Ref.update(
					calls,
					Array.append(Array.join([command.command, ...Array.filter(command.args, Predicate.isString)], ' '))
				)
				const reply = Option.getOrThrow(Array.head(yield* Ref.get(remaining)))
				yield* Ref.update(remaining, Array.drop(1))
				return ChildProcessSpawner.makeHandle({
					all: Stream.empty,
					exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(reply.code)),
					exitStatus: Effect.succeed(Status.Exited({code: ChildProcessSpawner.ExitCode(reply.code)})),
					getInputFd: Function.constant(Sink.drain),
					getOutputFd: Function.constant(Stream.empty),
					isRunning: Effect.succeed(false),
					kill: () => Effect.void,
					pid: ChildProcessSpawner.ProcessId(42),
					stderr: Stream.encodeText(Stream.make(reply.stderr)),
					stdin: Sink.drain,
					stdout: Stream.encodeText(Stream.make(reply.stdout)),
					unref: Effect.succeed(Effect.void)
				})
			})
		)
	}
})

it('skips a release once a newer one or the same version is out, and keeps the last fingerprint otherwise', () => {
	const states = Array.map(
		[
			'{"versions": "0.1.12", "fingerprint": "abc"}',
			'{"versions": ["0.1.9", "0.1.11"], "fingerprint": "abc"}',
			'{"versions": ["0.1.9", "0.1.10"], "fingerprint": "abc"}',
			'{"versions": ["0.1.0", "1.0.99", "0.1.9-rc.20"]}',
			'{"versions": ["0.1.0"], "fingerprint": null}',
			'{"versions": ["0.1.9"], "fingerprint": "abc"}'
		],
		json => registryState(Schema.decodeSync(RegistryMetadata)(json), 10)
	)
	assert.deepStrictEqual(states, [
		RegistryState.cases.Superseded.make({}),
		RegistryState.cases.Superseded.make({}),
		RegistryState.cases.Published.make({}),
		RegistryState.cases.Unpublished.make({fingerprint: Option.none()}),
		RegistryState.cases.Unpublished.make({fingerprint: Option.none()}),
		RegistryState.cases.Unpublished.make({fingerprint: Option.some('abc')})
	])
})

it('tells a package npm never saw from a registry that did not answer', () => {
	assert.isTrue(missingPackage(NOT_FOUND))
	assert.isTrue(missingPackage({stderr: '', stdout: '{"error": {"code": "E404"}}'}))
	assert.isFalse(missingPackage({stderr: 'npm error code ETIMEDOUT', stdout: ''}))
})

it.layer(
	Layer.mergeAll(
		Path.layer,
		Layer.succeed(
			FileSystem.FileSystem,
			FileSystem.makeNoop({readFileString: () => Effect.succeed('{"name": "@deslop/stash"}')})
		)
	)
)(test =>
	test.effect(
		'stops at the first unreadable registry state before any publish',
		Effect.fnUntraced(function* () {
			const outage = yield* scripted([{code: 1, stderr: 'npm error code EAI_AGAIN', stdout: ''}])
			const failure = yield* Effect.flip(
				Effect.provideService(
					readRegistry('/repo', 'apps/stash', 10),
					ChildProcessSpawner.ChildProcessSpawner,
					outage.spawner
				)
			)
			assert.instanceOf(failure, ReleaseError)
			assert.deepStrictEqual(yield* Ref.get(outage.calls), ['npm view @deslop/stash versions fingerprint --json'])
			// An empty list is no registry state: nothing to compare against.
			const empty = yield* scripted([{code: 0, stderr: '', stdout: '{"versions": []}'}])
			assert.isTrue(
				yield* Effect.isFailure(
					Effect.provideService(
						readRegistry('/repo', 'apps/stash', 10),
						ChildProcessSpawner.ChildProcessSpawner,
						empty.spawner
					)
				)
			)
		})
	)
)

const publishWith = Effect.fnUntraced(function* (replies: readonly Reply[]) {
	const npm = yield* scripted(replies)
	const fiber = yield* publishTarball(
		{directory: '/repo/apps/stash', name: '@deslop/stash', version: '0.1.10'},
		'stash.tgz'
	).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, npm.spawner), Effect.exit, Effect.forkChild)
	yield* TestClock.adjust('15 seconds')
	const exit = yield* Fiber.join(fiber)
	return {calls: yield* Ref.get(npm.calls), exit}
})

it.effect(
	'retries a publish only after a transparency log refusal, and accepts a version npm already holds',
	Effect.fnUntraced(function* () {
		const held = yield* publishWith([TLOG, {code: 0, stderr: '', stdout: '0.1.10\n'}])
		assert.isTrue(Exit.isSuccess(held.exit))
		assert.deepStrictEqual(held.calls, [
			'npm publish --loglevel=warn stash.tgz',
			'npm view @deslop/stash@0.1.10 version'
		])

		const retried = yield* publishWith([TLOG, NOT_FOUND, {code: 0, stderr: '', stdout: '+ @deslop/stash@0.1.10'}])
		assert.isTrue(Exit.isSuccess(retried.exit))
		assert.strictEqual(retried.calls.length, 3)

		const refused = yield* publishWith([{code: 1, stderr: 'npm error code E403', stdout: ''}])
		assert.isTrue(Exit.isFailure(refused.exit))
		assert.strictEqual(refused.calls.length, 1)

		const exhausted = yield* publishWith([TLOG, NOT_FOUND, TLOG, NOT_FOUND, TLOG])
		assert.isTrue(Exit.isFailure(exhausted.exit))
		assert.strictEqual(Array.countBy(exhausted.calls, String.startsWith('npm publish')), 3)
	})
)

it('deletes only completed runs without a live artifact, oldest first and within budget', () => {
	assert.deepStrictEqual(staleRuns([30, 10, 20, 10], [20]), [10, 30])
	assert.strictEqual(staleRuns(Array.range(1, 400), []).length, 300)
	assert.deepStrictEqual(Array.head(staleRuns(Array.range(1, 400), [1])), Option.some(2))
})
